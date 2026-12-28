"""Process-environment settings; importing this module performs no I/O."""

import os
from collections.abc import Mapping
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    environment: str = "development"

    def __post_init__(self) -> None:
        if self.environment not in {"development", "test", "production"}:
            raise ValueError("RECS_V2_ENV must be development, test or production")

    @classmethod
    def from_environment(cls, values: Mapping[str, str] | None = None) -> "Settings":
        values = os.environ if values is None else values
        return cls(environment=values.get("RECS_V2_ENV", "development"))
