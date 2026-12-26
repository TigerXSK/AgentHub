"""所有可用的轉接器。"""
from .claude_code import ClaudeCode
from .codex_cli import Codex
from .demo import Demo
from .live import Live
from .openai_api import PRESETS, OpenAICompatible
from .other_cli import Antigravity, CustomCLI


def build(secrets):
    items = [ClaudeCode(), Codex(), Antigravity()]
    items += [OpenAICompatible(p, secrets) for p in PRESETS]
    items += [CustomCLI(), Demo(), Live()]
    return {a.id: a for a in items}
