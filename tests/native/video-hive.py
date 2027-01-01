"""Private Windows hive and read-only observations for the video editor probe."""
import ctypes as api
import json
from pathlib import Path
import sys
import winreg

import psutil

user = api.windll.user32


def observe(pid, port):
    process = psutil.Process(pid)
    sockets = [s.laddr.ip for s in process.net_connections('tcp')
               if s.status == 'LISTEN' and s.laddr.port == port]
    windows = []

    @api.WINFUNCTYPE(api.c_int, api.c_void_p, api.c_void_p)
    def visit(hwnd, _):
        handle = api.c_void_p(hwnd)
        owner = api.c_uint()
        user.GetWindowThreadProcessId(handle, api.byref(owner))
        if owner.value == pid and user.IsWindowVisible(handle):
            windows.append(dict(hwnd=hwnd, dpi=user.GetDpiForWindow(handle)))
        return True

    user.EnumWindows(visit, 0)
    return dict(listeners=sockets, windows=windows)


def display(action, directory):
    root = Path(directory).resolve(strict=True)
    if root.parent != Path('temp/native-probe').resolve() or not root.name.startswith('video-'):
        raise ValueError('Unowned staging directory')
    hive = root / 'display.hiv'
    if hive.resolve() != hive or hive.exists() != (action == 'read'):
        raise ValueError('Unexpected display hive')
    key = api.c_void_p()
    error = api.windll.advapi32.RegLoadAppKeyW(str(hive), api.byref(key), winreg.KEY_ALL_ACCESS, 0, 0)
    if error:
        raise api.WinError(error)
    try:
        name = r'Software\AgentRunnerHub.VideoEditor.Display'
        if action == 'seed':
            with winreg.CreateKey(key.value, name) as sub:
                winreg.SetValueEx(sub, 'Unrelated', 0, winreg.REG_SZ, root.name)
        with winreg.OpenKey(key.value, name) as sub:
            return dict(winreg.EnumValue(sub, n)[:2] for n in range(winreg.QueryInfoKey(sub)[1]))
    finally:
        winreg.CloseKey(key.value)


if __name__ == '__main__':
    operation, *args = sys.argv[1:]
    if operation == 'observe':
        print(json.dumps(observe(*map(int, args))))
    elif operation in ('seed', 'read'):
        print(json.dumps(display(operation, *args)))
    else:
        raise ValueError(operation)
