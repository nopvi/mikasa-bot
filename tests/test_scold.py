from __future__ import annotations

from mikasa.owner import contains_forbidden_owner_text
from mikasa.scold import TAG_ONLY_SCOLD_POOL, tag_only_scold


def test_tag_only_scold_pool_is_varied_and_safe():
    assert len(TAG_ONLY_SCOLD_POOL) > 1
    assert len(set(TAG_ONLY_SCOLD_POOL)) == len(TAG_ONLY_SCOLD_POOL)
    for line in TAG_ONLY_SCOLD_POOL:
        assert line.strip()
        assert contains_forbidden_owner_text(line) is False


def test_tag_only_scold_is_deterministic_by_seed():
    assert tag_only_scold(0) == TAG_ONLY_SCOLD_POOL[0]
    assert tag_only_scold(-1) == TAG_ONLY_SCOLD_POOL[1]
    assert tag_only_scold(len(TAG_ONLY_SCOLD_POOL)) == TAG_ONLY_SCOLD_POOL[0]
