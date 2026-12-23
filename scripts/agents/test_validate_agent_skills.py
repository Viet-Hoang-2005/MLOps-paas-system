"""Local checks: python -m unittest scripts.test_validate_agent_skills."""

import tempfile
import unittest
from pathlib import Path

from scripts.agents.validate_agent_skills import validate


class SkillChecks(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.skill = self.root / ".agents/skills/example"
        (self.skill / "agents").mkdir(parents=True)
        (self.skill / "references").mkdir()
        self.index = self.root / "AGENTS.md"
        self.index.write_text("[Example](.agents/skills/example/SKILL.md)")
        self.entry = self.skill / "SKILL.md"
        self.entry.write_text(
            "---\nname: example\ndescription: Local test\n---\n[Start](references/start.md)"
        )
        self.ui = self.skill / "agents/openai.yaml"
        self.ui.write_text(
            "interface:\n  display_name: Example\n  short_description: A local skill for testing links\n"
            "  default_prompt: Use $example here\n"
        )
        self.doc = self.skill / "references/start.md"
        self.doc.write_text("[Root](../../../../AGENTS.md#start)")

    def check_error(self, expected):
        errors = validate(self.root)
        self.assertTrue(any(expected in e for e in errors), errors)

    def test_valid(self):
        self.assertEqual(validate(self.root), [])

    def test_missing_reference(self):
        self.doc.unlink()
        self.check_error("missing or case-mismatched")

    def test_case(self):
        self.doc.write_text("[Root](../../../../agents.md)")
        self.check_error("case-mismatched")

    def test_orphan_cycle(self):
        for name, other in (("a", "b"), ("b", "a")):
            self.doc.with_name(name + ".md").write_text(f"[other]({other}.md)")
        self.assertEqual(len(validate(self.root)), 2)
        self.check_error("unreachable")

    def test_wrong_name(self):
        self.entry.write_text(self.entry.read_text().replace("example", "another"))
        self.check_error("differs from directory")

    def test_registration(self):
        self.index.write_text("No routes")
        self.check_error("unregistered")

    def test_bad_yaml(self):
        self.ui.write_text("interface: [")
        self.check_error("invalid YAML")

    def test_prompt_prefix(self):
        self.ui.write_text(self.ui.read_text().replace("$example", "$example-extra"))
        self.check_error("default_prompt")

    def test_personal_path(self):
        self.doc.write_text("Open C:/Users/person/repo")
        self.check_error("machine-specific")

    def test_escape(self):
        self.doc.write_text("[outside](../../../../../)")
        self.check_error("missing or case-mismatched")
