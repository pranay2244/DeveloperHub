from __future__ import annotations

import os
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

from app.modules.gamecut.services.exceptions import GameCutServiceError

_PICKER_TIMEOUT_SECONDS = 120


class NativePickerUnavailableError(GameCutServiceError):
    """Raised when the host OS or environment cannot display a native folder/file dialog."""

    status_code = 501


class NativePickerCancelledError(GameCutServiceError):
    """Raised when the user explicitly cancels the native folder/file dialog."""

    status_code = 200


class NativePickerPermissionError(GameCutServiceError):
    """Raised when the OS blocks the native picker due to privacy or automation permissions."""

    status_code = 403


@dataclass(frozen=True)
class NativePickerCapabilities:
    supported: bool
    platform: str
    supports_folder: bool
    supports_file: bool
    reason: str | None = None


def _is_headless_linux() -> bool:
    return not (os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))


def get_native_picker_capabilities(platform_name: str | None = None) -> NativePickerCapabilities:
    """Report whether the backend process can launch a native OS folder/file picker dialog."""
    current = (platform_name or sys.platform).lower()
    if current == "darwin":
        return NativePickerCapabilities(
            supported=True,
            platform="macos",
            supports_folder=True,
            supports_file=True,
            reason=None,
        )
    if current == "win32":
        return NativePickerCapabilities(
            supported=True,
            platform="windows",
            supports_folder=True,
            supports_file=True,
            reason=None,
        )
    if current.startswith("linux"):
        return NativePickerCapabilities(
            supported=False,
            platform="linux",
            supports_folder=False,
            supports_file=False,
            reason=(
                "Native folder and file selection requires StudioDeck to run locally on a macOS or Windows desktop."
                if _is_headless_linux()
                else "Native OS picker support is currently available on macOS and Windows desktop backends."
            ),
        )
    return NativePickerCapabilities(
        supported=False,
        platform=current or "unknown",
        supports_folder=False,
        supports_file=False,
        reason="Native OS picker dialogs are supported on macOS and Windows desktop backends only.",
    )


def _escape_applescript_string(raw: str) -> str:
    cleaned = raw.replace("\x00", " ").replace("\r", " ").replace("\n", " ")
    return cleaned.replace("\\", "\\\\").replace('"', '\\"')


def _escape_powershell_single_quoted(raw: str) -> str:
    cleaned = raw.replace("\x00", " ").replace("\r", " ").replace("\n", " ")
    return cleaned.replace("'", "''")


def _normalize_selected_path(stdout: str) -> Path:
    selected = stdout.strip()
    if not selected:
        raise NativePickerCancelledError("Selection was cancelled.")
    # Take the first non-empty line in case host tooling appends trailing whitespace.
    first_line = next((line.strip() for line in selected.splitlines() if line.strip()), "")
    if not first_line:
        raise NativePickerCancelledError("Selection was cancelled.")
    if "\x00" in first_line:
        raise NativePickerUnavailableError("Selected path contained invalid characters.")
    return Path(os.path.realpath(first_line))


def _handle_macos_error(stderr: str, returncode: int) -> None:
    msg = (stderr or "").strip()
    lower = msg.lower()
    if "-128" in lower or "user canceled" in lower or "user cancelled" in lower:
        raise NativePickerCancelledError("Folder or file selection was cancelled.")
    if (
        "-1743" in lower
        or "not authorized" in lower
        or "not permitted" in lower
        or "operation not permitted" in lower
        or "permission denied" in lower
    ):
        raise NativePickerPermissionError(
            "macOS blocked StudioDeck from opening the native picker. Check System Settings → "
            "Privacy & Security → Automation / Files & Folders for your terminal or IDE, then try again."
        )
    if returncode != 0:
        raise NativePickerUnavailableError(
            msg or f"Native macOS picker failed with exit code {returncode}."
        )


def _run_subprocess(args: list[str], *, timeout: int = _PICKER_TIMEOUT_SECONDS) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        args,
        shell=False,
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False,
    )


def _pick_folder_macos(prompt: str) -> Path:
    safe_prompt = _escape_applescript_string(prompt)
    script = (
        f'set chosenFolder to choose folder with prompt "{safe_prompt}"\n'
        "return POSIX path of chosenFolder"
    )
    try:
        proc = _run_subprocess(["osascript", "-e", script])
    except FileNotFoundError as exc:
        raise NativePickerUnavailableError(
            "macOS osascript utility is unavailable; cannot open native folder picker."
        ) from exc
    except subprocess.TimeoutExpired as exc:
        raise NativePickerUnavailableError(
            "The native folder picker timed out waiting for a selection."
        ) from exc

    if proc.returncode != 0:
        _handle_macos_error(proc.stderr, proc.returncode)
    return _normalize_selected_path(proc.stdout)


def _pick_file_macos(prompt: str, allowed_extensions: tuple[str, ...] | None) -> Path:
    safe_prompt = _escape_applescript_string(prompt)
    type_clause = ""
    if allowed_extensions:
        exts = [ext.lstrip(".").lower() for ext in allowed_extensions if ext.strip().lstrip(".")]
        if exts:
            formatted = ", ".join(f'"{_escape_applescript_string(ext)}"' for ext in exts)
            type_clause = f" of type {{{formatted}}}"
    script = (
        f'set chosenFile to choose file with prompt "{safe_prompt}"{type_clause}\n'
        "return POSIX path of chosenFile"
    )
    try:
        proc = _run_subprocess(["osascript", "-e", script])
    except FileNotFoundError as exc:
        raise NativePickerUnavailableError(
            "macOS osascript utility is unavailable; cannot open native file picker."
        ) from exc
    except subprocess.TimeoutExpired as exc:
        raise NativePickerUnavailableError(
            "The native file picker timed out waiting for a selection."
        ) from exc

    if proc.returncode != 0:
        _handle_macos_error(proc.stderr, proc.returncode)
    return _normalize_selected_path(proc.stdout)


def _pick_folder_windows(prompt: str) -> Path:
    safe_prompt = _escape_powershell_single_quoted(prompt)
    ps_script = (
        "Add-Type -AssemblyName System.Windows.Forms; "
        "$dialog = New-Object System.Windows.Forms.FolderBrowserDialog; "
        f"$dialog.Description = '{safe_prompt}'; "
        "$dialog.ShowNewFolderButton = $false; "
        "$dialog.UseDescriptionForTitle = $true; "
        "$result = $dialog.ShowDialog(); "
        "if ($result -eq [System.Windows.Forms.DialogResult]::OK) { "
        "Write-Output $dialog.SelectedPath } else { exit 2 }"
    )
    try:
        proc = _run_subprocess(
            ["powershell", "-NoProfile", "-NonInteractive", "-STA", "-Command", ps_script]
        )
    except FileNotFoundError as exc:
        raise NativePickerUnavailableError(
            "PowerShell is unavailable; cannot open the Windows folder picker."
        ) from exc
    except subprocess.TimeoutExpired as exc:
        raise NativePickerUnavailableError(
            "The native Windows folder picker timed out waiting for a selection."
        ) from exc

    if proc.returncode == 2:
        raise NativePickerCancelledError("Folder selection was cancelled.")
    if proc.returncode != 0:
        stderr = (proc.stderr or "").strip()
        if "access is denied" in stderr.lower() or "unauthorized" in stderr.lower():
            raise NativePickerPermissionError(
                "Windows blocked access to the selected folder. Check folder permissions and try again."
            )
        raise NativePickerUnavailableError(
            stderr or f"Windows folder picker failed with exit code {proc.returncode}."
        )
    return _normalize_selected_path(proc.stdout)


def _pick_file_windows(prompt: str, allowed_extensions: tuple[str, ...] | None) -> Path:
    safe_prompt = _escape_powershell_single_quoted(prompt)
    if allowed_extensions:
        patterns = ";".join(f"*.{ext.lstrip('.').lower()}" for ext in allowed_extensions if ext.strip().lstrip("."))
        filter_str = f"Video files ({patterns})|{patterns}|All files (*.*)|*.*"
    else:
        filter_str = "All files (*.*)|*.*"
    safe_filter = _escape_powershell_single_quoted(filter_str)
    ps_script = (
        "Add-Type -AssemblyName System.Windows.Forms; "
        "$dialog = New-Object System.Windows.Forms.OpenFileDialog; "
        f"$dialog.Title = '{safe_prompt}'; "
        f"$dialog.Filter = '{safe_filter}'; "
        "$dialog.Multiselect = $false; "
        "$result = $dialog.ShowDialog(); "
        "if ($result -eq [System.Windows.Forms.DialogResult]::OK) { "
        "Write-Output $dialog.FileName } else { exit 2 }"
    )
    try:
        proc = _run_subprocess(
            ["powershell", "-NoProfile", "-NonInteractive", "-STA", "-Command", ps_script]
        )
    except FileNotFoundError as exc:
        raise NativePickerUnavailableError(
            "PowerShell is unavailable; cannot open the Windows file picker."
        ) from exc
    except subprocess.TimeoutExpired as exc:
        raise NativePickerUnavailableError(
            "The native Windows file picker timed out waiting for a selection."
        ) from exc

    if proc.returncode == 2:
        raise NativePickerCancelledError("File selection was cancelled.")
    if proc.returncode != 0:
        stderr = (proc.stderr or "").strip()
        if "access is denied" in stderr.lower() or "unauthorized" in stderr.lower():
            raise NativePickerPermissionError(
                "Windows blocked access to the selected file. Check file permissions and try again."
            )
        raise NativePickerUnavailableError(
            stderr or f"Windows file picker failed with exit code {proc.returncode}."
        )
    return _normalize_selected_path(proc.stdout)


def pick_folder(
    prompt: str = "Select a folder containing game recordings",
    *,
    platform_name: str | None = None,
) -> Path:
    """Open the operating system's native folder picker and return the chosen canonical path."""
    caps = get_native_picker_capabilities(platform_name)
    if not caps.supported:
        raise NativePickerUnavailableError(
            caps.reason or "Native folder picker is unavailable on this platform."
        )
    if caps.platform == "macos":
        return _pick_folder_macos(prompt)
    if caps.platform == "windows":
        return _pick_folder_windows(prompt)
    raise NativePickerUnavailableError("Native folder picker is unavailable on this platform.")


def pick_file(
    prompt: str = "Select the recording video file",
    *,
    allowed_extensions: tuple[str, ...] | None = None,
    platform_name: str | None = None,
) -> Path:
    """Open the operating system's native file picker and return the chosen canonical path."""
    caps = get_native_picker_capabilities(platform_name)
    if not caps.supported:
        raise NativePickerUnavailableError(
            caps.reason or "Native file picker is unavailable on this platform."
        )
    if caps.platform == "macos":
        return _pick_file_macos(prompt, allowed_extensions)
    if caps.platform == "windows":
        return _pick_file_windows(prompt, allowed_extensions)
    raise NativePickerUnavailableError("Native file picker is unavailable on this platform.")
