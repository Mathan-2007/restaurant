import os
import subprocess
import re
from urllib.parse import unquote, urlsplit
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

database = urlsplit(os.environ['DATABASE_URL'])
assert database.scheme == 'mysql' and database.hostname in {'127.0.0.1', 'localhost'} and database.path.endswith('_test'), 'Use a dedicated local test database'
fixture_environment = {**os.environ, 'MYSQL_PWD': unquote(database.password or '')}
query = "SELECT r.name, u.email FROM User u JOIN Role r ON r.id=u.roleId WHERE u.email LIKE CONCAT(LOWER(r.name), '-%@restaurant.test') ORDER BY u.createdAt DESC"
output = subprocess.check_output(['mysql', '--protocol=tcp', '-h', database.hostname, '-P', str(database.port or 3306), '-u', unquote(database.username or ''), '-N', database.path.lstrip('/'), '-e', query], env=fixture_environment, text=True)
fixtures = {}
for line in output.splitlines():
    role, email = line.split('\t')
    fixtures.setdefault(role, email)

screenshots = Path(os.environ.get('SCREENSHOT_DIR', '/tmp/restaurantos-browser'))
screenshots.mkdir(exist_ok=True)
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
    specs = [
        ('ADMIN', 'Executive Dashboard', 'Branches', {'width': 1440, 'height': 960}),
        ('MANAGER', 'Overview', 'Reports', {'width': 1280, 'height': 900}),
        ('CASHIER', 'Home', 'Takeaway', {'width': 414, 'height': 896}),
        ('WAITER', 'Home', 'New Order', {'width': 390, 'height': 844}),
        ('KITCHEN_STAFF', 'Live Orders', 'Preparing', {'width': 820, 'height': 1180}),
    ]
    for role, landing, destination, viewport in specs:
        context = browser.new_context(viewport=viewport)
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(os.environ.get('FRONTEND_URL', 'http://localhost:15317') + '/', wait_until='networkidle')
        page.get_by_label('Email address').fill(fixtures[role])
        page.get_by_label('Password', exact=True).fill('RestaurantOS-Fixture-2026')
        page.get_by_role('button', name='Sign in', exact=True).click()
        expect(page.locator('main.workspace')).to_be_visible(timeout=12000)
        link = page.get_by_role('link', name=destination, exact=True)
        visible = link.filter(visible=True)
        if visible.count():
            visible.first.click()
        else:
            expect(page.get_by_label('Go to page')).to_have_value(landing)
            page.get_by_label('Go to page').select_option(label=destination)
        expect(page).to_have_url(re.compile('/' + destination.lower().replace(' ', '-') + '$'))
        expect(page.locator('main.workspace')).to_be_visible()
        if role == 'MANAGER':
            report_api = re.compile(r'/api/reports/[^/]+/sales\?')
            page.route(report_api, lambda route: route.fulfill(status=503, json={'success': False, 'message': 'Report service unavailable'}))
            page.reload(wait_until='networkidle')
            expect(page.get_by_role('button', name='Retry report')).to_be_visible(timeout=12000)
            expect(page.locator('.metric-card')).to_have_count(0)
            page.unroute(report_api)
            page.get_by_role('button', name='Retry report').click()
            expect(page.locator('.metric-card').first).to_be_visible()
        page.reload(wait_until='networkidle')
        expect(page).to_have_url(re.compile('/' + destination.lower().replace(' ', '-') + '$'))
        expect(page.locator('main.workspace')).to_be_visible()
        if role == 'KITCHEN_STAFF':
            page.evaluate('''() => {
                window.alertTones = [];
                const start = OscillatorNode.prototype.start;
                OscillatorNode.prototype.start = function (...args) {
                    start.apply(this, args);
                    this.addEventListener('ended', () => window.alertTones.push(this.frequency.value), { once: true });
                };
            }''')
            page.get_by_text('Alert sounds', exact=True).press('Enter')
            for alert in ('new orders', 'edited orders', 'cancelled orders'):
                page.get_by_role('button', name=f'Preview sound for {alert}').click()
            page.wait_for_function('window.alertTones.length === 3')
            assert page.evaluate('window.alertTones') == [620, 410, 260]
            page.get_by_label('Edited orders', exact=True).uncheck()
            expect(page.get_by_label('Edited orders', exact=True)).not_to_be_checked()
            page.get_by_role('button', name='Enable sound alerts', exact=True).click()
            expect(page.get_by_role('button', name='Mute alerts', exact=True)).to_have_attribute('aria-pressed', 'true')
            print('Chromium rendered and completed three distinct kitchen alert tones', flush=True)
        assert not errors, errors
        page.screenshot(path=str(screenshots / f'{role.lower()}.png'), full_page=True)
        print(f'{role}: login, {destination}, refresh, {viewport} passed', flush=True)
        context.close()
    def new_workspace(role, viewport):
        context = browser.new_context(viewport=viewport)
        page = context.new_page()
        page.goto(os.environ.get('FRONTEND_URL', 'http://localhost:15317') + '/')
        page.get_by_label('Email address').fill(fixtures[role])
        page.get_by_label('Password', exact=True).fill('RestaurantOS-Fixture-2026')
        page.get_by_role('button', name='Sign in', exact=True).click()
        expect(page.locator('main.workspace')).to_be_visible(timeout=12000)
        return context, page

    def confirm(area, action):
        area.get_by_role('button', name=action, exact=True).click()
        area.get_by_role('button', name=action, exact=True).click()

    cashier_context, cashier = new_workspace('CASHIER', {'width': 414, 'height': 896})
    cashier.get_by_label('Go to page').select_option(label='Takeaway')
    cashier.get_by_role('button', name=re.compile(r'Add Test dinner')).click()
    confirm(cashier, 'Submit order')
    confirmation = cashier.get_by_text(re.compile(r'Order ORD-[A-Z0-9-]+ submitted\.'))
    expect(confirmation).to_be_visible()
    order_number = re.search(r'ORD-[A-Z0-9-]+', confirmation.inner_text()).group(0)
    checkout = cashier.locator('article').filter(has=cashier.get_by_role('heading', name=order_number))
    checkout.get_by_role('button', name='Generate invoice').click()
    expect(checkout.get_by_role('link', name=re.compile(r'INV-'))).to_be_visible()
    confirm(checkout, 'Record manual payment')
    expect(cashier.get_by_text(re.compile(r'Payment recorded · Change'))).to_be_visible()

    kitchen_context, kitchen = new_workspace('KITCHEN_STAFF', {'width': 820, 'height': 1180})
    ticket = kitchen.locator('.kitchen-card').filter(has_text=order_number)
    expect(ticket).to_be_visible()
    for status in ['Accept', 'Start preparing', 'Mark ready']:
        ticket.get_by_role('button', name=status, exact=True).click()
    expect(ticket.get_by_text('ready', exact=True).first).to_be_visible()

    expect(checkout.get_by_role('button', name='Hand over order', exact=True)).to_be_enabled(timeout=15000)
    confirm(checkout, 'Hand over order')
    expect(checkout).to_have_count(0)
    cashier.screenshot(path=str(screenshots / 'takeaway-after-handoff.png'), full_page=True)
    print('Browser takeaway: submit, invoice, cash, prepare, live handoff passed', flush=True)
    kitchen.get_by_role('link', name='Inventory Checks', exact=True).click()
    kitchen.get_by_text('Record remaining food', exact=True).press('Enter')
    kitchen.get_by_label('Food item').select_option(label='Test dinner')
    for label, count in [('Prepared portions', '9'), ('Sold portions', '2'), ('Wasted portions', '1'), ('Counted portions', '6')]:
        kitchen.get_by_label(label, exact=True).fill(count)
    kitchen.get_by_role('button', name='Submit food count').click()
    expect(kitchen.get_by_text('Count submitted for review.')).to_be_visible()

    manager_context, manager = new_workspace('MANAGER', {'width': 1280, 'height': 900})
    manager.get_by_role('navigation', name='Workspace').get_by_role('link', name='Inventory', exact=True).click()
    manager.get_by_role('button', name='Review remaining food').click()
    count = manager.locator('details.journal-entry').filter(has_text=re.compile(r'Test dinner · pending', re.I)).first
    count.locator('summary').press('Enter')
    expect(count.get_by_text('Expected 6 · Counted 6 · Difference 0 portions')).to_be_visible()
    count.get_by_label('Portions to carry forward').fill('4')
    count.get_by_label('Portions to dispose').fill('2')
    count.get_by_label('Review reason').fill('Reconciled food count in Chromium')
    count.get_by_role('button', name='Approve count').click()
    expect(manager.get_by_text('Food count review saved.')).to_be_visible()
    expect(manager.get_by_text('Carry forward 4 · Dispose 2 portions').first).to_be_visible()
    manager.screenshot(path=str(screenshots / 'food-count-review.png'), full_page=True)
    print('Browser remaining food: kitchen count and Manager disposition review passed', flush=True)
    manager_context.close()
    cashier_context.close()
    kitchen_context.close()
    browser.close()
