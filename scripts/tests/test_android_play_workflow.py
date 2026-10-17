"""Local workflow regression tests; requires PyYAML, never runs upload steps."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

import yaml

WORKFLOW = Path(__file__).resolve().parents[2] / '.github/workflows/android-play-closed.yml'


class AndroidPlayWorkflowTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.workflow = yaml.safe_load(WORKFLOW.read_text())
        cls.steps = cls.workflow['jobs']['build-and-publish']['steps']

    def step(self, step_id):
        return next(step for step in self.steps if step.get('id') == step_id)

    def run_script(self, script, folder, **env):
        result = subprocess.run(
            ['bash', '-e', '-c', script], cwd=folder,
            env={'PATH': os.defpath, 'GITHUB_OUTPUT': str(folder / 'output'),
                 'GITHUB_STEP_SUMMARY': str(folder / 'summary'), **env},
            capture_output=True, text=True,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse((folder / 'INJECTED').exists())

    def test_yaml_and_all_run_scripts(self):
        self.assertEqual(self.workflow['name'], 'Android Play Closed (+ Internal)')
        for step in self.steps:
            if 'run' in step:
                with self.subTest(step=step['name']):
                    self.assertNotIn('${{', step['run'])
                    result = subprocess.run(['bash', '-n'], input=step['run'], text=True, capture_output=True)
                    self.assertEqual(result.returncode, 0, result.stderr)

    def test_release_notes_are_literal(self):
        notes = self.step('notes')
        self.assertEqual(notes['env']['RELEASE_NOTES'], '${{ github.event.inputs.release_notes }}')
        payload = '"; touch INJECTED; #\n$(touch INJECTED) `touch INJECTED`\nArabic: تحسينات \\ $HOME'
        for value in ['Normal release notes', payload, '']:
            with self.subTest(value=value), tempfile.TemporaryDirectory() as tmp:
                folder = Path(tmp)
                self.run_script(notes['run'], folder, RELEASE_NOTES=value,
                                VERSION_NAME=payload, VERSION_CODE='42')
                expected = value or f'Medicine Support Hub {payload} (42) — bug fixes and improvements.'
                self.assertEqual((folder / 'play-whatsnew/whatsnew-en-US').read_text(), expected + '\n')
                self.assertEqual((folder / 'output').read_text(), 'dir=play-whatsnew\n')

    def test_version_overrides_are_single_literal_arguments(self):
        step = self.step('bump')
        for key in ['VERSION_CODE', 'VERSION_NAME']:
            self.assertEqual(step['env'][key], '${{ github.event.inputs.' + key.lower() + ' }}')
        # Stub node to capture arguments; the real version bumper is not invoked.
        stub = 'node() { printf "%s\\0" "$@" > args; }\n'
        payload = '"; touch INJECTED; # $(touch INJECTED) `touch INJECTED`'
        for value in ['', payload]:
            with self.subTest(value=value), tempfile.TemporaryDirectory() as tmp:
                folder = Path(tmp)
                (folder / 'android/app').mkdir(parents=True)
                (folder / 'android/app/build.gradle').write_text('versionCode 42\nversionName "1.2.3"\n')
                self.run_script(stub + step['run'], folder, VERSION_CODE=value, VERSION_NAME=value)
                expected = ['scripts/bump-android-version.mjs']
                if value:
                    expected += ['--version-code', value, '--version-name', value]
                self.assertEqual((folder / 'args').read_bytes(), ('\0'.join(expected) + '\0').encode())

    def test_upload_summary_keeps_values_literal(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            payload = '$(touch INJECTED) `touch INJECTED` "; touch INJECTED; #'
            self.run_script(self.step('uploaded_ok')['run'], folder,
                            VERSION_NAME=payload, VERSION_CODE='42', INTERNAL_TRACK=payload,
                            CLOSED_TRACK=payload, PACKAGE_NAME='com.medicinesupporthub.app')
            self.assertIn(payload, (folder / 'summary').read_text())


if __name__ == '__main__':
    unittest.main()
