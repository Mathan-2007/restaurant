import os
import re
import subprocess
from decimal import Decimal
from pathlib import Path
from urllib.parse import unquote, urlsplit
from playwright.sync_api import sync_playwright, expect

database = urlsplit(os.environ['DATABASE_URL'])
assert database.scheme == 'mysql' and database.hostname in {'127.0.0.1', 'localhost'} and database.path.endswith('_test'), 'Use a dedicated local test database'
frontend_url = os.environ.get('FRONTEND_URL', 'http://localhost:15317')
assert urlsplit(frontend_url).hostname in {'127.0.0.1', 'localhost'}, 'Point the test at the dedicated local frontend'
mysql = ['mysql', '--protocol=tcp', '-h', database.hostname, '-P', str(database.port or 3306),
         '-u', unquote(database.username or ''), '-N', database.path.lstrip('/')]
mysql_env = {**os.environ, 'MYSQL_PWD': unquote(database.password or '')}
sql = """SELECT u.email FROM User u JOIN Role r ON r.id=u.roleId
JOIN EmployeeShopAssignment a ON a.userId=u.id JOIN ShopSettings s ON s.shopId=a.shopId
WHERE r.name='CASHIER' AND u.email LIKE 'cashier-%@restaurant.test'
AND s.currency='INR' AND s.upiId IS NOT NULL AND s.upiMerchantName IS NOT NULL
ORDER BY u.createdAt DESC LIMIT 1"""
email = subprocess.check_output(mysql + ['-e', sql], env=mysql_env, text=True).strip()
assert email, 'Configure UPI for an INR branch with a cashier browser fixture'
screenshots = Path(os.environ.get('SCREENSHOT_DIR', '/tmp/restaurantos-browser'))
screenshots.mkdir(parents=True, exist_ok=True)
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
    context = browser.new_context(viewport={'width': 414, 'height': 896})
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(frontend_url)
    page.get_by_label('Email address').fill(email)
    page.get_by_label('Password', exact=True).fill('RestaurantOS-Fixture-2026')
    page.get_by_role('button', name='Sign in', exact=True).click()
    expect(page.locator('main.workspace')).to_be_visible(timeout=12000)
    page.get_by_label('Go to page').select_option(label='Takeaway')
    page.get_by_role('button', name=re.compile('Add Test dinner')).click()
    def confirm(area, action):
        area.get_by_role('button', name=action, exact=True).click()
        area.get_by_role('button', name=action, exact=True).click()

    confirm(page, 'Submit order')
    order_line = page.get_by_text(re.compile(r'Order ORD-[A-Z0-9-]+ submitted\.'))
    expect(order_line).to_be_visible()
    order_id = re.search(r'ORD-[A-Z0-9-]+', order_line.inner_text()).group(0)
    checkout = page.locator('article').filter(has=page.get_by_role('heading', name=order_id))
    checkout.get_by_role('button', name='Generate invoice').click()
    expect(checkout.get_by_role('link', name=re.compile(r'INV-'))).to_be_visible()
    total = Decimal(checkout.get_by_label('Payment amount').input_value())
    assert total > 1
    checkout.get_by_label('Payment amount').fill('1.00')
    checkout.get_by_label('Payment method').select_option('UPI')
    expect(checkout.get_by_role('button', name='Record manual payment')).to_be_disabled()
    display = checkout.get_by_role('button', name='Show customer QR · ₹1.00')
    display.click()
    panel = page.get_by_role('dialog')
    expect(panel.get_by_role('heading', name='Pay ₹1.00 by UPI')).to_be_visible()
    expect(panel.get_by_role('button', name='Print QR')).to_be_enabled()
    assert panel.locator('img').evaluate('(img) => img.complete && img.naturalWidth > 0')
    panel.screenshot(path=str(screenshots / 'upi-customer-qr.png'))
    with page.expect_popup() as print_page:
        panel.get_by_role('button', name='Print QR').click()
    preview = print_page.value
    expect(preview.get_by_role('heading', name='Pay ₹1.00 by UPI')).to_be_visible()
    preview.wait_for_function('document.querySelector("img")?.naturalWidth > 0')
    preview.pdf(path=str(screenshots / 'upi-print-preview.pdf'))
    preview.close()
    panel.get_by_role('button', name='Close').click()
    checkout.get_by_role('checkbox', name=re.compile('I confirmed the UPI payment')).check()
    confirm(checkout, 'Record manual payment')
    expect(checkout.get_by_text('Partially paid', exact=True)).to_be_visible()
    expect(checkout.get_by_label('Payment amount')).to_have_value(f'{total - 1:.2f}')
    checkout.get_by_label('Payment method').select_option('CASH')
    confirm(checkout, 'Record manual payment')
    expect(checkout.get_by_text('Paid in full', exact=True)).to_be_visible()
    checkout.get_by_text('Payment history (2)').click()
    expect(checkout.get_by_text(re.compile('manually confirmed')).first).to_be_visible()
    page.screenshot(path=str(screenshots / 'upi-partial-checkout.png'), full_page=True)
    assert not errors, errors
    print('Mobile checkout: QR, UPI confirmation, partial balance, cash remainder, two recorded tenders passed')
    browser.close()
