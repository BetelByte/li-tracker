"""Run: python3 tests/browser/correction-check.py (Bun + local Chromium)."""
import html
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

fixture = Path(__file__).with_name('correction-fixture.js').resolve()
browser = os.getenv('CHROMIUM') or shutil.which('chromium') or shutil.which('chromium-browser')
if not browser:
    raise SystemExit('Set CHROMIUM to a Chromium executable')
widths = [320, 390]
with tempfile.TemporaryDirectory() as work:
    tmp = Path(work)
    subprocess.run(['bun', 'build', str(fixture), '--target=browser', '--outfile', str(tmp / 'fixture.js')], check=True)
    (tmp / 'fixture.html').write_text('''<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; form-action 'none'">
<style>html,body,#root{height:100%;margin:0}</style><div id="root"></div><script>''' +
        (tmp / 'fixture.js').read_text().replace('</script', '<\\/script') + '</script>')
    (tmp / 'run.html').write_text('''<!doctype html><meta charset="utf-8"><output></output><script>
const reports=[];onmessage=e=>{reports.push(e.data);document.querySelector('output').textContent=JSON.stringify(reports)}
</script>''' + ''.join(f'<iframe width="{w}" height="750" src="fixture.html"></iframe>' for w in widths))
    run = subprocess.run([browser, '--headless', '--disable-gpu', '--disable-dev-shm-usage',
                          '--disable-background-networking', '--no-first-run', '--user-data-dir=' + str(tmp / 'profile'),
                          '--dump-dom', '--virtual-time-budget=5000', (tmp / 'run.html').as_uri()],
                         capture_output=True, text=True, timeout=60)
    match = re.search(r'<output>(.+?)</output>', run.stdout, re.S)
    if run.returncode or not match:
        raise SystemExit('No browser results: ' + run.stderr[-1500:])
    reports = sorted(json.loads(html.unescape(match[1])), key=lambda r: r['width'])
    if [r['width'] for r in reports] != widths:
        raise SystemExit('Missing or incorrect viewport: ' + str(reports))
    for r in reports:
        for case, error in r['cases'].items():
            print(f"{r['width']} px {case}: {error or 'PASS'}")
    if any(any(r['cases'].values()) for r in reports):
        raise SystemExit(1)
