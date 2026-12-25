"""Run from the repo root: python3 tests/browser/check-reply-layout.py
Requires Bun and a Chromium executable (or set CHROMIUM to its path).
"""
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

fixtures = Path(__file__).resolve().parent
browser = os.getenv('CHROMIUM') or shutil.which('chromium') or shutil.which('chromium-browser')
if not browser:
    raise SystemExit('Set CHROMIUM to a Chromium executable')
widths = [320, 390, 1280]
with tempfile.TemporaryDirectory() as work:
    tmp = Path(work)
    subprocess.run(['bun', 'build', str(fixtures / 'reply-layout.js'), '--target=browser',
                    '--outfile', str(tmp / 'fixture.js')], check=True)
    # Inline the local bundle so the fixture needs no server, file access flag,
    # extension installation, or access to an existing browser profile.
    html = (fixtures / 'reply-layout.html').read_text().replace('src="./fixture.js">',
            '>' + (tmp / 'fixture.js').read_text().replace('</script', '<\\/script'))
    (tmp / 'fixture.html').write_text(html)
    (tmp / 'run.html').write_text('''<!doctype html><meta charset="utf-8"><output></output><script>
    const received=[];onmessage=e=>{received.push(e.data);document.querySelector('output').textContent=JSON.stringify(received)};
    </script>''' + ''.join(f'<iframe width="{w}" height="800" src="fixture.html"></iframe>' for w in widths))
    run = subprocess.run([browser, '--headless', '--disable-gpu', '--disable-dev-shm-usage',
                          '--disable-background-networking', '--no-first-run',
                          '--user-data-dir=' + str(tmp / 'profile'), '--dump-dom', '--virtual-time-budget=5000',
                          (tmp / 'run.html').as_uri()], capture_output=True, timeout=60)
    output = re.search(r'<output>(.*?)</output>', run.stdout.decode(), re.S)
    if run.returncode or not output or not output[1]:
        raise SystemExit('No browser results: ' + run.stderr.decode()[-1500:])
    reports = json.loads(output[1])
    rows = sorted((r for report in reports for r in report['results']), key=lambda r: (r['viewport'], r['mode']))
    for r in rows:
        print('{viewport:4} {mode:7} clean={clean} tagged={tagged} unbroken={unbroken}'.format(**r))
    errors = [msg for report in reports for msg in report['errors']]
    if errors or [(r['viewport'], r['mode']) for r in rows] != [(w, m) for w in widths for m in ['bubble', 'minimal']]:
        raise SystemExit('FAIL: ' + ', '.join(errors or ['missing viewport or mode']))
    print('PASS: reply layout and mount lifecycle')
