"""Run the real Fihrist API against a disposable MariaDB database.

The runner copies only the tested PHP source into a temporary webroot,
uses a throwaway administrator, and refuses non-test DB names. No ISBN
provider, external API or real library data participates.
"""
import http.cookiejar
import json
import os
import pathlib
import shutil
import socket
import subprocess
import tempfile
import time
import unittest
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
DB = "fihrist_ci_test"
ADMIN_PASSWORD = "fixture-admin-only-2027"
MEMBER_PASSWORD = "fixture-member-only"


def request(opener, base, action, body=None):
    payload = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(
        f"{base}/api.php?a={action}", data=payload,
        headers={"Content-Type": "application/json"},
    )
    try:
        with opener.open(req, timeout=10) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as response:
        return response.code, json.load(response)


class LibraryFlow(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.environ.get("DB_NAME") != DB or os.environ.get("DB_USER") != DB:
            raise RuntimeError("Only the disposable fihrist_ci_test DB/user are allowed")
        if os.environ.get("DB_HOST") != "127.0.0.1":
            raise RuntimeError("Only a local test DB is allowed")
        cls.tmp = tempfile.TemporaryDirectory(prefix="fihrist-test-")
        cls.addClassCleanup(cls.tmp.cleanup)
        web = pathlib.Path(cls.tmp.name)
        for name in ("api.php", "db.php", "index.html"):
            shutil.copy2(ROOT / name, web / name)
        for dirname in ("js", "css"):
            shutil.copytree(ROOT / dirname, web / dirname)
        (web / "config.php").write_text(
            "<?php return json_decode(getenv('FIHRIST_TEST_CONFIG'), true);\n"
        )
        env = dict(os.environ, FIHRIST_INITIAL_ADMIN_PASSWORD=ADMIN_PASSWORD,
                   FIHRIST_TEST_CONFIG=json.dumps({
                       "host": "127.0.0.1", "port": int(os.environ["DB_PORT"]),
                       "name": DB, "user": DB, "pass": os.environ["DB_PASS"],
                   }))
        cls.env, cls.web = env, web
        # Refuse a database with existing library records.
        probe = subprocess.run(
            ["php", "-r", "require 'db.php'; $p=pdo(); foreach (['books','members','loans','admins','trash'] as $t) { if ((int)$p->query('SELECT COUNT(*) FROM '.$t)->fetchColumn()) exit(42); }"],
            cwd=web, env=env, capture_output=True, text=True,
        )
        if probe.returncode:
            raise RuntimeError(f"Test DB must be empty ({probe.returncode}): {probe.stderr}")
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        cls.base = f"http://127.0.0.1:{port}"
        cls.log = open(web / "server.log", "w+")
        cls.addClassCleanup(cls.log.close)
        cls.server = subprocess.Popen(["php", "-S", f"127.0.0.1:{port}", "-t", str(web)],
                                      env=env, stdout=cls.log, stderr=subprocess.STDOUT)
        def stop():
            cls.server.terminate()
            try:
                cls.server.wait(timeout=5)
            except subprocess.TimeoutExpired:
                cls.server.kill()
                cls.server.wait()
            cls.log.seek(0)
            print(cls.log.read()[-12000:])
        cls.addClassCleanup(stop)
        for _ in range(60):
            try:
                with urllib.request.urlopen(cls.base + "/api.php?a=brand", timeout=2):
                    break
            except OSError:
                if cls.server.poll() is not None:
                    raise RuntimeError("PHP server exited")
                time.sleep(.2)
        else:
            raise RuntimeError("PHP server did not start")

    def client(self):
        return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def call(self, client, action, body=None, expect=200):
        code, data = request(client, self.base, action, body)
        self.assertEqual(code, expect, f"{action}: {data}")
        return data

    def sql(self, code):
        subprocess.run(["php", "-r", "require 'db.php'; " + code],
                       cwd=self.web, env=self.env, check=True)

    def test_stock_return_restore(self):
        admin = self.client()
        self.call(admin, "get", expect=401)
        self.call(admin, "login", {"username": "admin", "password": ADMIN_PASSWORD})
        book = {"id": 101, "title": "Sentetik kitap", "author": "Test yazar", "totalStock": 3}
        self.call(admin, "book_add", dict(book, id=102, totalStock=1, currentStock=2), expect=400)
        self.call(admin, "book_add", dict(book, id=102, totalStock=0), expect=400)
        self.call(admin, "book_update", dict(book, id=999), expect=404)
        self.call(admin, "book_add", book, expect=201)
        m1 = {"id": 201, "name": "Test Üye 1", "username": "fixture1", "password": MEMBER_PASSWORD}
        m2 = {"id": 202, "name": "Test Üye 2", "username": "fixture2", "password": MEMBER_PASSWORD}
        for member in (m1, m2):
            self.call(admin, "member_add", member, expect=201)
        first = self.call(admin, "loan_create", {"bookId": 101, "memberId": 201,
                                                "issueDate": "2026-12-01", "dueDate": "2027-12-01"}, expect=201)["id"]
        second = self.call(admin, "loan_create", {"bookId": 101, "memberId": 202,
                                                 "issueDate": "2026-12-01", "dueDate": "2026-12-15"}, expect=201)["id"]
        self.sql("$p=pdo(); $p->exec(\"UPDATE loans SET status='OVERDUE' WHERE member_id=202\");")
        self.call(admin, "book_update", dict(book, title="Yeni başlık"))
        data = self.call(admin, "get")
        self.assertEqual((data["b"][0]["totalStock"], data["b"][0]["currentStock"]), (3, 1))
        self.assertEqual({l["id"] for l in data["l"]}, {first, second})
        self.assertEqual(self.call(admin, "book_update", dict(book, totalStock=2))["currentStock"], 0)
        self.call(admin, "book_update", dict(book, totalStock=1), expect=400)
        data = self.call(admin, "get")
        self.assertEqual((data["b"][0]["totalStock"], data["b"][0]["currentStock"]), (2, 0))
        self.call(admin, "book_update", dict(book, title="", totalStock=2), expect=400)
        self.call(admin, "book_update", dict(book, totalStock=2.5), expect=400)
        self.assertEqual(self.call(admin, "get")["b"][0]["totalStock"], 2)
        self.call(admin, "member_update", dict(m1, id=999, username="notfound"), expect=404)
        self.call(admin, "member_update", dict(m1, name="Güncellenmiş test üye", password=""))
        member_client = self.client()
        self.call(member_client, "login", {"username": m1["username"], "password": MEMBER_PASSWORD})
        portal = self.call(member_client, "get")
        self.assertEqual(portal["member"]["name"], "Güncellenmiş test üye")
        self.assertEqual([x["id"] for x in portal["loans"]], [first])
        self.call(admin, "book_delete", {"id": 101}, expect=400)
        self.call(admin, "member_delete", {"id": 201}, expect=400)
        self.call(admin, "loan_delete", {"id": first}, expect=400)
        for _ in range(2):
            self.call(admin, "loan_return", {"id": first})
            data = self.call(admin, "get")
            self.assertEqual(data["b"][0]["currentStock"], 1)
            self.assertEqual(next(x for x in data["u"] if x["id"] == 201)["activeLoans"], 0)
        self.call(admin, "loan_delete", {"id": first})
        self.assertNotIn(first, [x["id"] for x in self.call(admin, "get")["l"]])
        trash = self.call(admin, "trash_list")["items"]
        entries = [t for t in trash if t["entity"] == "loans" and t["record_id"] == first]
        self.assertEqual(len(entries), 1)
        trash_id = entries[0]["id"]
        # Conflict must leave both the existing record and the deleted payload intact.
        self.sql("""$p=pdo(); $p->prepare("INSERT INTO loans(id,book_id,member_id,status) VALUES(?,101,201,'RETURNED')")->execute([""" + repr(first) + "]);")
        self.call(admin, "trash_restore", {"id": trash_id}, expect=409)
        self.assertEqual(len([t for t in self.call(admin, "trash_list")["items"] if t["id"] == trash_id]), 1)
        self.sql("$p=pdo(); $p->prepare('DELETE FROM loans WHERE id=?')->execute([" + repr(first) + "]);")
        self.call(admin, "trash_restore", {"id": trash_id})
        self.call(admin, "trash_restore", {"id": trash_id}, expect=404)
        data = self.call(admin, "get")
        self.assertEqual(len([x for x in data["l"] if x["id"] == first]), 1)
        self.assertEqual(data["b"][0]["currentStock"], 1)
        self.assertEqual(next(x for x in data["u"] if x["id"] == 201)["activeLoans"], 0)
        overdue = self.call(admin, "loan_extend", {"id": second, "expectedDueDate": "2026-12-15"})
        self.assertEqual(overdue["dueDate"], "2026-12-22")
        self.call(admin, "loan_extend", {"id": second, "expectedDueDate": "2026-12-15"}, expect=409)
        self.call(admin, "loan_extend", {"id": first, "expectedDueDate": "2027-12-01"}, expect=409)
        snapshot = self.call(admin, "get")
        stale = {"b": [{"id": 101, "totalStock": 99}], "u": [], "l": [], "theme": "light"}
        self.call(admin, "save", stale, expect=409)
        self.assertEqual(self.call(admin, "get")["b"], snapshot["b"])
        self.call(admin, "save", {"s": {"name": "Test kitaplığı"}, "theme": "light"})
        self.assertEqual(self.call(admin, "get")["s"]["name"], "Test kitaplığı")
        # Batch/import behavior is server-authoritative and a failed batch is atomic.
        item = {"isbn": "9780000000001", "title": "Test toplu kitap", "author": "Yazar", "quantity": 2}
        first_batch = {"items": [item], "mode": "add", "operationId": "1" * 32}
        first_result = self.call(admin, "book_batch", first_batch)
        self.assertEqual((first_result["added"], first_result["bumped"]), (1, 0))
        self.assertEqual(self.call(admin, "book_batch", first_batch), first_result)
        other = dict(first_batch, operationId="2" * 32)
        self.assertEqual(self.call(admin, "book_batch", other)["bumped"], 1)
        skip = dict(first_batch, operationId="3" * 32, mode="skip")
        self.assertEqual(self.call(admin, "book_batch", skip)["skipped"], 1)
        invalid = {"items": [item, dict(item, quantity=0)], "mode": "add", "operationId": "4" * 32}
        self.call(admin, "book_batch", invalid, expect=400)
        self.call(admin, "book_batch", dict(first_batch, items=[dict(item, quantity=3)]), expect=409)
        books = self.call(admin, "get")["b"]
        imported = [b for b in books if b["isbn"] == item["isbn"]]
        self.assertEqual(len(imported), 1)
        self.assertEqual((imported[0]["totalStock"], imported[0]["currentStock"]), (4, 4))
        if os.environ.get("CHROME_BIN"):
            subprocess.run(["node", str(ROOT / "tests/browser.mjs"), self.base, ADMIN_PASSWORD],
                           check=True, timeout=120)


if __name__ == "__main__":
    unittest.main(verbosity=2)
