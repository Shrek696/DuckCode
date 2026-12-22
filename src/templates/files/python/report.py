import csv
from dataclasses import dataclass
from pathlib import Path
from statistics import mean


@dataclass
class Summary:
    warmest: str
    coldest: str
    mean: float


def read_temperatures(path: Path) -> dict[str, float]:
    """Read a CSV file with the columns month and celsius."""
    with path.open(encoding="utf-8", newline="") as file:
        return {row["month"]: float(row["celsius"]) for row in csv.DictReader(file)}


def summary(temperatures: dict[str, float]) -> Summary:
    return Summary(
        warmest=max(temperatures, key=temperatures.__getitem__),
        coldest=min(temperatures, key=temperatures.__getitem__),
        mean=mean(temperatures.values()),
    )


def bar_chart(values: dict[str, float], width: int = 32) -> str:
    """Draw one bar per value, scaled to the largest one."""
    low, high = min(values.values()), max(values.values())
    lines = []
    for label, value in values.items():
        length = round((value - low) / (high - low) * width) + 1
        lines.append(f"{label:<10}{value:>6.1f}  {'█' * length}")
    return "\n".join(lines)
