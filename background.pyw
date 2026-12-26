"""不開視窗，在背景啟動 AgentHub。登入電腦後自動啟動用；後面加 open 會再打開畫面，圖示用的是這個。"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from agenthub import cli, shortcut  # noqa: E402

sys.exit(shortcut.open_page() if sys.argv[1:] == ["open"] else cli.main(["up"]))
