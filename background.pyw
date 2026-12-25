"""自動啟動用：不開視窗，在背景啟動 AgentHub。"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from agenthub import cli  # noqa: E402

sys.exit(cli.main(["up"]))
