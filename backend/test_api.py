import importlib
import os
import tempfile
import unittest
from pathlib import Path


class ApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        os.environ["PENCIL_GRID_DB"] = str(Path(cls.temp.name) / "test.sqlite3")
        cls.api = importlib.import_module("backend.app")
        cls.api.startup()

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def register(self, username):
        return self.api.register(self.api.Credentials(username=username, password="correct-horse-pencil-42"))

    def user_for(self, access):
        payload = self.api.decode_token(access, "access")
        with self.api.db() as connection:
            return connection.execute("SELECT id,username,password_hash FROM users WHERE id=?", (payload["sub"],)).fetchone()

    def test_auth_and_owned_puzzle(self):
        auth = self.register("gridtester")
        user = self.user_for(auth["access"])
        candidates = [
            {"answer":"CONSTITUTION","clue":"Supreme law"},{"answer":"ARTICLE","clue":"Major division"},
            {"answer":"LIBERTY","clue":"Protected freedom"},{"answer":"RATIFY","clue":"Approve formally"},
            {"answer":"SENATE","clue":"Upper chamber"},{"answer":"VETO","clue":"Reject a bill"},
            {"answer":"CLAUSE","clue":"A legal provision"},{"answer":"STANDING","clue":"Right to sue"},
            {"answer":"PARDON","clue":"Executive forgiveness"},{"answer":"COMMERCE","clue":"Trade"},
        ]
        puzzle = self.api.generate(self.api.GenerateRequest(topic="Constitutional law", method="topic", size="S", aiCandidates=candidates), user)
        self.assertEqual(puzzle["creatorName"], "gridtester")
        puzzle["visibility"] = "unlisted"
        puzzle["playMode"] = "collaborative"
        saved = self.api.save_puzzle(puzzle["id"], puzzle, user)
        self.assertEqual(saved["playMode"], "collaborative")
        self.assertEqual(len(self.api.list_mine(user)), 1)
        first = self.api.create_session(puzzle["id"], self.api.SessionRequest(), user)
        second = self.api.create_session(puzzle["id"], self.api.SessionRequest(), user)
        self.assertEqual(first["label"], "Live link 1")
        self.assertEqual(second["label"], "Live link 2")
        self.assertEqual((first["filledSquares"], first["totalSquares"]), (0, sum(bool(cell) for row in puzzle["grid"] for cell in row)))
        renamed = self.api.rename_session(puzzle["id"], first["id"], self.api.SessionRequest(label="Family solve"), user)
        self.assertEqual(renamed["label"], "Family solve")
        shared = self.api.get_session(first["id"])
        self.assertEqual(shared["puzzle"]["id"], puzzle["id"])
        self.api.revoke_session(puzzle["id"], second["id"], user)
        self.assertEqual([session["id"] for session in self.api.list_sessions(puzzle["id"], user)], [first["id"]])

    def test_password_change_and_refresh_rotation(self):
        auth = self.register("passwordcheck")
        user = self.user_for(auth["access"])
        self.api.change_password(self.api.PasswordRequest(currentPassword="correct-horse-pencil-42", newPassword="new-correct-horse-pencil-84"), user)
        fresh = self.api.login(self.api.Credentials(username="passwordcheck", password="new-correct-horse-pencil-84"))
        rotated = self.api.refresh(self.api.RefreshRequest(refresh=fresh["refresh"]))
        self.assertNotEqual(rotated["refresh"], fresh["refresh"])
        with self.assertRaises(self.api.HTTPException):
            self.api.decode_token(fresh["refresh"], "refresh")


if __name__ == "__main__":
    unittest.main()
