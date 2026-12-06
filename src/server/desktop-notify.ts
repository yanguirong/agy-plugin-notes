import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const NOTIFY_TIMEOUT_MS = 10_000;
const ANTIGRAVITY_WINDOWS_AUMID = 'electron.app.Antigravity';
const WINDOWS_POWERSHELL_AUMID =
  '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';

let cachedWindowsAppId: string | null = null;
let resolvingWindowsAppId: Promise<string> | null = null;

export interface DesktopNotificationPayload {
  title: string;
  body: string;
}

export interface DesktopNotifyResult {
  ok: boolean;
  error?: string;
}

export type DesktopNotifier = (payload: DesktopNotificationPayload) => Promise<DesktopNotifyResult>;

function sanitizeText(raw: string, maxLen: number): string {
  const clean = String(raw ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

export function escapeXml(raw: string): string {
  return raw
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&apos;');
}

function encodePowershell(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

async function resolveWindowsAppId(): Promise<string> {
  if (cachedWindowsAppId) return cachedWindowsAppId;
  if (resolvingWindowsAppId) return resolvingWindowsAppId;

  resolvingWindowsAppId = (async () => {
    const discoverScript = [
      "$ErrorActionPreference = 'SilentlyContinue'",
      `$hit = Get-StartApps | Where-Object { $_.AppID -eq '${ANTIGRAVITY_WINDOWS_AUMID}' -or $_.Name -eq 'Antigravity' } | Select-Object -First 1`,
      'if ($hit -and $hit.AppID) { Write-Output $hit.AppID }',
    ].join('\n');
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-WindowStyle',
          'Hidden',
          '-ExecutionPolicy',
          'Bypass',
          '-EncodedCommand',
          encodePowershell(discoverScript),
        ],
        { windowsHide: true, timeout: NOTIFY_TIMEOUT_MS },
      );
      const found = String(stdout ?? '').trim().split(/\r?\n/u)[0]?.trim();
      cachedWindowsAppId = found || WINDOWS_POWERSHELL_AUMID;
      return cachedWindowsAppId;
    } catch {
      // Transient PowerShell timeout/error: fall back for this toast without permanently caching fallback AUMID.
      return WINDOWS_POWERSHELL_AUMID;
    } finally {
      resolvingWindowsAppId = null;
    }
  })();

  return resolvingWindowsAppId;
}

export function buildWindowsToastScript(
  title: string,
  body: string,
  appId = ANTIGRAVITY_WINDOWS_AUMID,
): string {
  const safeAppId = appId.replace(/'/gu, "''");
  const xml =
    `<toast><visual><binding template="ToastGeneric">` +
    `<text>${escapeXml(title)}</text>` +
    `<text>${escapeXml(body)}</text>` +
    `</binding></visual></toast>`;
  const xmlB64 = Buffer.from(xml, 'utf8').toString('base64');
  return [
    "$ErrorActionPreference = 'Stop'",
    '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
    '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null',
    `$rawXml = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${xmlB64}'))`,
    '$doc = New-Object Windows.Data.Xml.Dom.XmlDocument',
    '$doc.LoadXml($rawXml)',
    '$toast = [Windows.UI.Notifications.ToastNotification]::new($doc)',
    `[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${safeAppId}').Show($toast)`,
  ].join('\n');
}

export async function sendDesktopNotification(
  payload: DesktopNotificationPayload,
): Promise<DesktopNotifyResult> {
  const title = sanitizeText(payload.title, 120) || '智能便签';
  const body = sanitizeText(payload.body, 280) || '你有便签已到期';

  try {
    if (process.platform === 'win32') {
      const appId = await resolveWindowsAppId();
      const script = buildWindowsToastScript(title, body, appId);
      await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-WindowStyle',
          'Hidden',
          '-ExecutionPolicy',
          'Bypass',
          '-EncodedCommand',
          encodePowershell(script),
        ],
        { windowsHide: true, timeout: NOTIFY_TIMEOUT_MS },
      );
      return { ok: true };
    }

    if (process.platform === 'darwin') {
      await execFileAsync(
        'osascript',
        [
          '-e',
          'on run argv',
          '-e',
          'display notification (item 2 of argv) with title (item 1 of argv)',
          '-e',
          'end run',
          title,
          body,
        ],
        { timeout: NOTIFY_TIMEOUT_MS },
      );
      return { ok: true };
    }

    if (process.platform === 'linux') {
      await execFileAsync('notify-send', ['-a', 'Antigravity 智能便签', title, body], {
        timeout: NOTIFY_TIMEOUT_MS,
      });
      return { ok: true };
    }

    return { ok: false, error: `当前系统（${process.platform}）暂不支持桌面通知` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: msg || '发送桌面通知失败' };
  }
}
