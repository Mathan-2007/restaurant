"""Verify accounting screens against fixtures made by workflows.test.ts."""
import os
from datetime import datetime, timedelta
from pathlib import Path
import subprocess
from urllib.parse import unquote, urlsplit
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

database = urlsplit(os.environ['DATABASE_URL'])
assert database.scheme == 'mysql' and database.hostname in {'127.0.0.1', 'localhost'} and database.path.endswith('_test')
environment = {**os.environ, 'MYSQL_PWD': unquote(database.password or '')}


def select(query):
    command = ['mysql', '--protocol=tcp', '-h', database.hostname, '-P', str(database.port or 3306),
               '-u', unquote(database.username or ''), '-N', database.path.lstrip('/'), '-e', query]
    return subprocess.check_output(command, env=environment, text=True).strip()


finance_id, finance_code = select("SELECT id,code FROM Shop WHERE code LIKE 'FIN-%' ORDER BY createdAt DESC LIMIT 1").split('\t')
roles = {role: select(f"""SELECT u.email FROM User u JOIN Role r ON u.roleId=r.id
    WHERE r.name='{role}' AND u.email LIKE CONCAT(LOWER(r.name), '-%@restaurant.test') ORDER BY u.createdAt DESC LIMIT 1""")
    for role in ('ADMIN', 'MANAGER')}
frontend = os.environ.get('FRONTEND_URL', 'http://localhost:15317')
screenshots = Path(os.environ.get('SCREENSHOT_DIR', '/tmp/restaurantos-accounting'))
screenshots.mkdir(parents=True, exist_ok=True)


def sign_in(browser, role, width):
    context = browser.new_context(viewport={'width': width, 'height': 950}, accept_downloads=True)
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(frontend)
    page.get_by_label('Email address').fill(roles[role])
    page.get_by_label('Password', exact=True).fill('RestaurantOS-Fixture-2026')
    page.get_by_role('button', name='Sign in', exact=True).click()
    expect(page.locator('main.workspace')).to_be_visible(timeout=12000)
    return context, page, errors


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
    context, admin, errors = sign_in(browser, 'ADMIN', 1440)
    admin.get_by_role('link', name='Profit & Loss', exact=True).click()
    expect(admin.get_by_role('heading', name='Profit and loss by measure')).to_be_visible()
    branch_picker = admin.locator('.admin-toolbar details')
    branch_picker.locator('summary').press('Enter')
    expect(branch_picker).to_have_attribute('open', '')
    branch_choice = branch_picker.get_by_role('checkbox', name=f'{finance_code} · Finance fixture branch', exact=True)
    expect(branch_choice).to_be_visible(timeout=12000)
    branch_choice.check()
    for name, value in [('Net profit', '6.00'), ('Gross profit', '20.00')]:
        metric = admin.locator('.metric-card').filter(has=admin.get_by_text(name, exact=True))
        expect(metric).to_contain_text(value)
    admin.get_by_role('checkbox', name='Compare prior equal interval').check()
    comparison = admin.locator('section').filter(has=admin.get_by_role('heading', name='Prior equal interval'))
    expect(comparison.get_by_role('row', name='Net profit', exact=False)).to_contain_text('Unavailable')
    admin.get_by_role('button', name='View journal for cost of goods sold', exact=True).click()
    entry = admin.locator('.journal-entry').filter(has=admin.get_by_text('SALE ·', exact=False)).first
    entry.locator('summary').first.click()
    expect(entry.get_by_text('COST OF GOODS SOLD', exact=True)).to_be_visible()
    entry.get_by_text('Original business record', exact=True).click()
    expect(entry.locator('pre')).to_contain_text('orderNumber')
    with admin.expect_download() as download:
        admin.get_by_role('link', name='Export journal CSV').click()
    text = Path(download.value.path()).read_text()
    assert 'COST_OF_GOODS_SOLD' in text and 'SUPPLIER_SETTLEMENT' in text
    admin.screenshot(path=str(screenshots / 'profit-and-loss-1440.png'), full_page=True)

    admin.get_by_role('link', name='Suppliers', exact=True).click()
    suffix = uuid4().hex[:7]
    admin.get_by_role('button', name='Add supplier').click()
    admin.get_by_label('Supplier code').fill(f'UI-{suffix}')
    admin.get_by_label('Supplier name').fill(f'Browser grower {suffix}')
    admin.get_by_role('button', name='Save supplier').click()
    admin.get_by_label('Search suppliers').fill(f'Browser grower {suffix}')
    expect(admin.get_by_role('heading', name=f'Browser grower {suffix}')).to_be_visible()
    admin.get_by_role('link', name='Purchases', exact=True).click()
    admin.get_by_text('Create purchase', exact=True).click()
    admin.get_by_label('Record branch', exact=True).select_option(value=finance_id)
    admin.get_by_label('Supplier', exact=True).select_option(label=f'Browser grower {suffix}')
    admin.get_by_label('Linked ingredient').select_option(label='Onion (KG)')
    admin.get_by_label('Quantity', exact=True).fill('1')
    admin.get_by_label('Unit price').fill('8.00')
    admin.get_by_role('button', name='Save purchase').click()
    expect(admin.get_by_text('Purchase created for review.')).to_be_visible()
    admin.get_by_label('Filter by branch').select_option(value=finance_id)
    record = admin.locator('details.journal-entry').filter(has=admin.locator('summary').filter(has_text=f'Browser grower {suffix}'))
    record.locator('summary').click()
    record.get_by_label('Review reason').fill('Counted delivery in browser test')
    record.get_by_role('button', name='Approve and receive').click()
    expect(record.locator('summary')).to_contain_text('APPROVED')
    record.get_by_label('Payment amount').fill('8.00')
    record.get_by_label('Payment reason').fill('Browser cash payment')
    record.get_by_role('button', name='Record manual payment').click()
    expect(record.locator('summary')).to_contain_text('PAID')
    admin.screenshot(path=str(screenshots / 'purchases-1440.png'), full_page=True)
    admin.get_by_role('link', name='Users', exact=True).click()
    admin.get_by_role('button', name='Create user', exact=True).click()
    full_name = f'Browser manager {suffix}'
    admin.get_by_label('Full name').fill(full_name)
    admin.get_by_label('Email address').fill(f'manager-browser-{suffix}@example.test')
    admin.get_by_label('Temporary password', exact=True).fill('RestaurantOS-Browser-Fixture-2026')
    admin.get_by_label('Account role').select_option('MANAGER')
    admin.get_by_label('Change reason').fill('Create disposable browser manager')
    admin.get_by_role('button', name='Save account').click()
    admin.get_by_label('Search people').fill(full_name)
    account = admin.locator('details.journal-entry').filter(has=admin.locator('summary').filter(has_text=full_name))
    expect(account.locator('summary').first).to_be_visible()
    account.locator('summary').first.click()
    account.get_by_role('button', name='Edit account').click()
    admin.get_by_label('Phone', exact=True).fill('555-0100')
    admin.get_by_label('Change reason').fill(f'Add test manager contact number {suffix}')
    admin.get_by_role('button', name='Save account').click()
    expect(account.get_by_text('555-0100', exact=False)).to_be_visible()
    admin.screenshot(path=str(screenshots / 'admin-users-1440.png'), full_page=True)

    admin.get_by_role('link', name='Audit Logs', exact=True).click()
    admin.get_by_label('Action', exact=True).fill('USER_UPDATED')
    admin.get_by_role('button', name='Apply filters').click()
    event = admin.locator('details.journal-entry').filter(has_text=f'Add test manager contact number {suffix}')
    expect(event.locator('summary')).to_be_visible()
    event.locator('summary').click()
    expect(event.get_by_text('555-0100', exact=True)).to_be_visible()
    event.get_by_label('Administrative note').fill('Verified the contact change in Chromium')
    event.get_by_role('button', name='Append note').click()
    expect(event.get_by_text('Verified the contact change in Chromium', exact=False)).to_be_visible()
    admin.screenshot(path=str(screenshots / 'admin-audit-1440.png'), full_page=True)
    assert not errors, errors
    context.close()

    context, manager, errors = sign_in(browser, 'MANAGER', 390)
    manager.get_by_label('Go to page').select_option(label='Inventory')
    manager.get_by_text('Add ingredient', exact=True).click()
    ingredient = f'Browser herb {suffix}'
    manager.get_by_label('Ingredient name').fill(ingredient)
    manager.get_by_label('Category', exact=True).fill('Vegetables')
    manager.get_by_label('Stock unit').fill('KG')
    manager.get_by_role('button', name='Create ingredient').click()
    select_ingredient = manager.get_by_label('Ingredient', exact=True)
    select_ingredient.select_option(label=f'{ingredient} · 0 KG')
    manager.get_by_text('Record inventory movement', exact=True).click()
    manager.get_by_label('Movement type').select_option('ADDITION')
    manager.get_by_label('Movement quantity in KG').fill('2')
    manager.get_by_label('Movement note').fill('Counted initial herb stock')
    manager.get_by_role('button', name='Record movement').click()
    expect(manager.get_by_text('Current stock 2 KG', exact=False)).to_be_visible()
    manager.get_by_role('button', name='Recipes', exact=True).click()
    selector = manager.get_by_label('Menu item')
    dinner = selector.locator('option').filter(has_text='Test dinner')
    old_label = dinner.inner_text()
    previous_version = int(old_label.split('Version ')[1]) if 'Version ' in old_label else 0
    selector.select_option(value=dinner.get_attribute('value'))
    manager.get_by_label('Ingredient 1', exact=True).select_option(label=ingredient)
    manager.get_by_label('Quantity 1').fill('50')
    manager.get_by_label('Unit 1').fill('G')
    manager.get_by_label('Recipe change reason').fill('Tested recipe in browser')
    manager.get_by_role('button', name='Save recipe').click()
    expect(manager.get_by_label('Menu item').locator('option:checked')).to_contain_text(f'Version {previous_version + 1}')
    assert manager.evaluate('document.documentElement.scrollWidth <= window.innerWidth')
    manager.screenshot(path=str(screenshots / 'manager-recipe-390.png'), full_page=True)
    for width in (320, 375, 390, 768, 1024, 1440, 1920):
        manager.set_viewport_size({'width': width, 'height': 950})
        assert manager.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), f'Inventory overflow at {width}px: ' + str(manager.evaluate("[...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 8).map(e => [e.tagName, e.className, e.getBoundingClientRect().right])"))
    manager.set_viewport_size({'width': 390, 'height': 950})
    manager.get_by_label('Go to page').select_option(label='Employees')
    manager.get_by_role('button', name='Add employee').click()
    employee = f'Browser waiter {suffix}'
    manager.get_by_label('Full name').fill(employee)
    manager.get_by_label('Email address').fill(f'waiter-browser-{suffix}@example.test')
    manager.get_by_label('Temporary password', exact=True).fill('RestaurantOS-Shift-Fixture-2026')
    manager.get_by_role('button', name='Save employee').click()
    expect(manager.get_by_role('heading', name=employee)).to_be_visible()
    manager.get_by_role('button', name='Shifts', exact=True).click()
    manager.get_by_label('Shift employee').select_option(label=employee)
    manager.get_by_label('Shift name').fill('Browser opening')
    starts = datetime.now() + timedelta(days=1)
    manager.get_by_label('Start date and time').fill(starts.strftime('%Y-%m-%dT%H:%M'))
    manager.get_by_label('End date and time').fill((starts + timedelta(hours=2)).strftime('%Y-%m-%dT%H:%M'))
    manager.get_by_role('button', name='Schedule shift').click()
    expect(manager.get_by_text(f'Browser opening · {employee}', exact=True)).to_be_visible()
    manager.screenshot(path=str(screenshots / 'manager-shifts-390.png'), full_page=True)
    assert not errors, errors
    context.close()
    browser.close()

print('Admin P&L, journal CSV, supplier, purchase receipt and settlement; Admin accounts and audit notes; Manager ingredient, recipe, employee and shift mutations passed')
