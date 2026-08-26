import unittest
from backend.crossword import Candidate, build, validate

WORDS=[Candidate("CONSTITUTION","Supreme law",True),Candidate("ARTICLE","Major division"),Candidate("LIBERTY","Protected freedom"),Candidate("RATIFY","Approve"),Candidate("SENATE","Upper chamber"),Candidate("VETO","Reject a bill"),Candidate("CLAUSE","Provision"),Candidate("STANDING","Right to sue"),Candidate("PARDON","Executive forgiveness"),Candidate("COMMERCE","Trade")]

class BuilderTests(unittest.TestCase):
    def test_builds_connected_valid_grid(self):
        puzzle=build(WORDS,"M",42)
        validate(puzzle)
        self.assertGreaterEqual(len(puzzle["entries"]),5)
        self.assertTrue(any(len(cell["entryIds"])==2 for row in puzzle["grid"] for cell in row if cell))

    def test_required_failure_is_reported(self):
        with self.assertRaisesRegex(ValueError,"required words"):
            build(WORDS+[Candidate("ZZZZZ","Impossible",True)],"XS",3)

if __name__ == "__main__": unittest.main()
