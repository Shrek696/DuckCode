"""A small weather report.

Run it with the yellow button above, or type "python main.py" in the terminal.
"""

from pathlib import Path

from report import bar_chart, read_temperatures, summary


def main() -> None:
    temperatures = read_temperatures(Path("data/temperatures.csv"))

    print("Average temperature in Stockholm")
    print()
    print(bar_chart(temperatures))
    print()

    stats = summary(temperatures)
    print(f"Warmest: {stats.warmest} ({temperatures[stats.warmest]:.1f} °C)")
    print(f"Coldest: {stats.coldest} ({temperatures[stats.coldest]:.1f} °C)")
    print(f"Mean:    {stats.mean:.1f} °C")


if __name__ == "__main__":
    main()
