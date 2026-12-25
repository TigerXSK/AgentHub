"""AgentHub：多 AI agent 指揮台。只用 Python 標準函式庫。"""
__version__ = "1.6.0"

import sys

if sys.version_info < (3, 8):
    sys.exit("AgentHub 需要 Python 3.8 以上，目前是 %d.%d。" % sys.version_info[:2])

REPO = "https://github.com/TigerXSK/agenthub-plugin"      # 公開的那一份：夥伴的 agent 從這裡抓
