"""Bounded read workload against the disposable RestaurantOS API (default port 14317)."""
import concurrent.futures
import json
import math
import os
import subprocess
import time
import urllib.request
from urllib.parse import unquote, urlsplit

database = urlsplit(os.environ['DATABASE_URL'])
api = os.environ.get('API_URL', 'http://localhost:14317')
address = urlsplit(api)
assert database.hostname in {'127.0.0.1', 'localhost'} and database.path.endswith('_test')
assert address.hostname in {'127.0.0.1', 'localhost'} and address.port == 14317, 'Use the isolated fixture API'
environment = {**os.environ, 'MYSQL_PWD': unquote(database.password or '')}
sql = """SELECT u.email,a.shopId FROM User u JOIN ManagerShopAssignment a ON a.userId=u.id
WHERE u.email LIKE 'manager-%@restaurant.test' ORDER BY u.createdAt DESC LIMIT 1"""
command = ['mysql', '--protocol=tcp', '-h', database.hostname, '-P', str(database.port or 3306),
           '-u', unquote(database.username or ''), '-N', database.path.lstrip('/'), '-e', sql]
email, branch = subprocess.check_output(command, env=environment, text=True).strip().split('\t')
login = urllib.request.Request(f'{api}/api/auth/login', headers={'Content-Type': 'application/json'},
                               data=json.dumps({'email': email, 'password': 'RestaurantOS-Fixture-2026'}).encode())
with urllib.request.urlopen(login, timeout=8) as response:
    cookie = response.headers['Set-Cookie'].split(';')[0]

paths = [
    f'/api/shops/{branch}/dashboard', f'/api/inventory/{branch}', f'/api/reports/{branch}/sales',
    f'/api/orders/{branch}?limit=20', f'/api/tasks/{branch}', f'/api/notifications/{branch}?limit=10',
]


def measure(index):
    started = time.perf_counter()
    code = 0
    try:
        request = urllib.request.Request(api + paths[index % len(paths)], headers={'Cookie': cookie})
        with urllib.request.urlopen(request, timeout=8) as response:
            code = response.status
            assert json.load(response)['success']
    except (OSError, ValueError, AssertionError):
        code = 0
    return code, (time.perf_counter() - started) * 1000


started = time.perf_counter()
with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
    results = list(pool.map(measure, range(120)))
elapsed = time.perf_counter() - started
times = sorted(duration for _, duration in results)


def percentile(level):
    return round(times[math.ceil(level * len(times)) - 1], 2)


print(json.dumps({'requests': len(results), 'workers': 8, 'successful': sum(code == 200 for code, _ in results),
                  'rps': round(len(results) / elapsed, 2), 'p50_ms': percentile(.5), 'p95_ms': percentile(.95),
                  'max_ms': round(times[-1], 2)}))
assert all(code == 200 for code, _ in results)
