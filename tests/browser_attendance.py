import os
import subprocess
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import unquote, urlsplit

from playwright.sync_api import expect, sync_playwright


database = urlsplit(os.environ['DATABASE_URL'])
assert database.scheme == 'mysql' and database.hostname in {'127.0.0.1', 'localhost'} and database.path.endswith('_test'), 'Use a dedicated local test database'
environment = {**os.environ, 'MYSQL_PWD': unquote(database.password or '')}
query = "SELECT fullName, email FROM User WHERE email LIKE 'attendance.%@restaurant.test' ORDER BY createdAt DESC"
output = subprocess.check_output(['mysql', '--protocol=tcp', '-h', database.hostname, '-P', str(database.port or 3306), '-u', unquote(database.username or ''), '-N', database.path.lstrip('/'), '-e', query], env=environment, text=True)
accounts = {}
for line in output.splitlines():
    name, email = line.split('\t')
    accounts.setdefault(name, email)
assert {'coworker', 'supervisor'} <= accounts.keys(), 'Run attendance.test.ts against this database before the browser test'

screenshots = Path(os.environ.get('SCREENSHOT_DIR', '/tmp/restaurantos-browser'))
screenshots.mkdir(exist_ok=True)
base_url = os.environ.get('FRONTEND_URL', 'http://localhost:15317')

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))

    def visit_attendance(account, width, height):
        context = browser.new_context(viewport={'width': width, 'height': height})
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(base_url + '/')
        page.get_by_label('Email address').fill(accounts[account])
        page.get_by_label('Password', exact=True).fill('Attendance-Fixture-2026')
        page.get_by_role('button', name='Sign in', exact=True).click()
        expect(page.locator('main.workspace')).to_be_visible(timeout=12000)
        link = page.get_by_role('link', name='Attendance', exact=True).filter(visible=True)
        if link.count():
            link.first.click()
        else:
            page.get_by_label('Go to page').select_option(label='Attendance')
        return context, page, errors

    worker_context, worker, worker_errors = visit_attendance('coworker', 414, 896)
    expect(worker.get_by_role('heading', name='My attendance')).to_be_visible()
    shift = worker.locator('article').filter(has=worker.get_by_role('heading', name='Cash counter'))
    shift.get_by_role('button', name='Check in', exact=True).click()
    expect(worker.get_by_text('Checked in.', exact=True)).to_be_visible()
    shift.get_by_role('button', name='Check out', exact=True).click()
    expect(worker.get_by_text('Checked out.', exact=True)).to_be_visible()
    worker.screenshot(path=str(screenshots / 'staff-attendance.png'), full_page=True)

    manager_context, manager, manager_errors = visit_attendance('supervisor', 1280, 900)
    expect(manager.get_by_role('heading', name='Attendance records')).to_be_visible()
    record = manager.locator('article').filter(has=manager.get_by_role('heading', name='coworker · Cash counter'))
    record.get_by_role('button', name='Correct attendance', exact=True).click()
    check_in = manager.get_by_label('Actual check-in (local time)')
    corrected = datetime.fromisoformat(check_in.input_value()) - timedelta(minutes=5)
    check_in.fill(corrected.isoformat(timespec='milliseconds'))
    manager.get_by_label('Correction reason').fill('Browser fixture verified opening roster')
    manager.get_by_role('button', name='Save correction').click()
    expect(manager.get_by_text('Attendance corrected. The original times remain in the audit log.', exact=True)).to_be_visible()
    manager.screenshot(path=str(screenshots / 'manager-attendance.png'), full_page=True)
    assert not worker_errors + manager_errors, worker_errors + manager_errors
    worker_context.close()
    manager_context.close()
    browser.close()
    print('Browser attendance: staff check-in and check-out, manager correction passed', flush=True)
