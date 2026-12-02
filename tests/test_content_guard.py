import unittest
from render.content_guard import find_duplicate_content
class DuplicateContentGuardTests(unittest.TestCase):
    def test_different_title_does_not_bypass_same_story(self):
        candidate={"videoId":"new-id","title":"New headline","subtitle":"New subtitle","caption":"Fresh caption describing the repeated story.","moves":["e4","e5","Nf3","Nc6"],"segments":[{"text":"The challenger studies the central position carefully."}]}
        previous=[{"video_id":"old-id","status":"posted","video_title":"Earlier title","content_payload":{"caption":"Earlier caption","moves":["e4","e5","Nf3","Nc6"],"segments":[{"text":"The challenger studies the central position carefully."}]}}]
        self.assertIn("same chess line",find_duplicate_content(candidate,previous))
    def test_same_caption_blocks_even_when_moves_differ(self):
        candidate={"videoId":"new","caption":"A precise lesson about patience and the center."}
        previous=[{"video_id":"old","status":"posted","content_payload":{"caption":"A precise lesson about patience and the center."}}]
        self.assertIn("caption similarity",find_duplicate_content(candidate,previous))
    def test_unposted_and_same_video_records_are_ignored(self):
        candidate={"videoId":"same","caption":"Unique caption","moves":["d4"]}
        previous=[{"video_id":"same","status":"posted","content_payload":{"caption":"Unique caption"}},{"video_id":"other","status":"pending","content_payload":{"caption":"Unique caption"}}]
        self.assertIsNone(find_duplicate_content(candidate,previous))
    def test_distinct_story_is_allowed(self):
        candidate={"videoId":"new","caption":"Tactical endgame about passed pawns.","moves":["d4","d5","c4","e6"],"segments":[{"text":"The endgame turns on a distant passed pawn and precise king activity."}]}
        previous=[{"video_id":"old","status":"posted","content_payload":{"caption":"A quiet opening about developing pieces.","moves":["e4","e5","Nf3","Nc6"],"segments":[{"text":"The opening rewards careful development and central control."}]}}]
        self.assertIsNone(find_duplicate_content(candidate,previous))
if __name__=="__main__": unittest.main()
