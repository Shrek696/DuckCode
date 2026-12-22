"""DuckCode's half of the Python runtime.

Part of the memory snapshot every interpreter starts from. It prepares standard
input, runs the program the way `python main.py` would, and turns errors into
readable tracebacks and diagnostics.
"""

import ast
import asyncio
import atexit
import builtins
import code as codelib
import importlib
import io
import functools
import linecache
import os
import random
import sys
import time
import traceback
import types
from importlib.machinery import PathFinder

# Not used here. Python has to compile a module when it is imported first, so
# what many programs use is better read once, for the snapshot.
import base64, collections, contextlib, copy, csv, dataclasses, datetime  # noqa: E401, F401
import decimal, enum, fractions, glob, hashlib, heapq, itertools, json  # noqa: E401, F401
import logging, math, operator, pathlib, pprint, re, shutil, statistics  # noqa: E401, F401
import string, tempfile, textwrap, typing, unittest, uuid  # noqa: E401, F401

from _pyodide import _importhook
from pyodide.ffi import can_run_sync, run_sync, to_js

ROOT = "/project"

# The JavaScript side, see hostFunctions() in worker.ts. Set by prepare().
host = None
# Set while a program runs in the debugger.
debugger = None

# Frames of these files are DuckCode's or Pyodide's own business.
_LIBRARY = "/lib/python314.zip/"
_INTERNAL = (
    __file__.removesuffix(".py"),  # Also covers the debugger and the Matplotlib backend.
    f"{_LIBRARY}_pyodide/",
    f"{_LIBRARY}pyodide/",
    f"{_LIBRARY}bdb.py",
)

_NO_DESKTOP = "It opens desktop windows, and a browser tab can’t. For drawings, matplotlib works here."
_HINTS = {
    "tkinter": _NO_DESKTOP,
    "turtle": _NO_DESKTOP,
    "curses": "It takes over a real terminal, which this one isn’t.",
    "readline": "The terminal already offers line editing and a history.",
}


# --- Standard input ---------------------------------------------------------


class _Keyboard(io.RawIOBase):
    """Input that was passed in, followed by what the user types."""

    def __init__(self):
        self._rest = b""

    def readable(self):
        return True

    def isatty(self):
        return host.interactive()

    def readinto(self, buffer):
        if not self._rest:
            self._rest = self._next_line().encode("utf-8", "surrogateescape")
        count = min(len(buffer), len(self._rest))
        buffer[:count] = self._rest[:count]
        self._rest = self._rest[count:]
        return count

    def _next_line(self):
        # An empty string is the end of input, None means that nothing is there yet.
        line = host.takeLine()
        if line is not None:
            return line
        sys.stdout.flush()
        sys.stderr.flush()
        if can_run_sync():
            return _wait_for(host.readLine())
        host.explainInput()
        return ""


# --- Waiting ----------------------------------------------------------------


def _wait_for(promise):
    """Pauses Python until a JavaScript promise settles.

    Pyodide leaves its event loop marked as running afterwards. A normal Python
    has none at that point, and asyncio.run() depends on it.
    """
    loop = asyncio._get_running_loop()
    try:
        return run_sync(promise)
    finally:
        asyncio._set_running_loop(loop)
        if debugger:
            debugger.catch_up(sys._getframe(1))


_native_sleep = getattr(time.sleep, "__wrapped__", time.sleep)
_plain_asyncio_run = getattr(asyncio.run, "__wrapped__", asyncio.run)


@functools.wraps(_native_sleep)
def _sleep(seconds, /):
    if seconds < 0:
        raise ValueError("sleep length must be non-negative")
    if can_run_sync():
        _wait_for(host.sleep(seconds * 1000))
    else:
        _native_sleep(seconds)


@functools.wraps(_plain_asyncio_run)
def _asyncio_run(main, *, debug=None, loop_factory=None):
    loop = asyncio._get_running_loop()
    inside_a_task = loop is not None and asyncio.current_task(loop) is not None
    if not inside_a_task:
        asyncio._set_running_loop(None)
    try:
        # Python's own version, which also cancels the tasks that are left over.
        return _plain_asyncio_run(main, debug=debug, loop_factory=loop_factory)
    finally:
        if not inside_a_task:
            asyncio._set_running_loop(None)


# --- Packages ---------------------------------------------------------------


def _package_for(name):
    """The package that provides a module, or None when there is no such package."""
    packages = _importhook.REPODATA_PACKAGES_IMPORT_TO_PACKAGE_NAME
    parts = name.split(".")
    for end in range(len(parts), 0, -1):
        package = packages.get(".".join(parts[:end]))
        if package:
            return package
    return None


class _Imports(ast.NodeVisitor):
    """Collects what a module imports, as (level, dotted name)."""

    def __init__(self):
        self.found = []

    def visit_Import(self, node):
        self.found += [(0, alias.name) for alias in node.names]

    def visit_ImportFrom(self, node):
        base = node.module or ""
        self.found += [(node.level, f"{base}.{alias.name}".strip(".")) for alias in node.names]

    def visit_If(self, node):
        test = node.test
        name = test.id if isinstance(test, ast.Name) else getattr(test, "attr", "")
        for child in node.orelse if name == "TYPE_CHECKING" else [*node.body, *node.orelse]:
            self.visit(child)


def _local_files(folder, name):
    """The project's own files that importing a dotted name would load."""
    files = []
    path = folder
    for part in name.split("."):
        path = f"{path}/{part}"
        if os.path.isfile(f"{path}.py"):
            return [*files, f"{path}.py"]
        if not os.path.isdir(path):
            return files
        files += [f"{path}/__init__.py"] if os.path.isfile(f"{path}/__init__.py") else []
    return files


def find_packages(source, filename, folder):
    """Packages a program needs, looking through its own modules as well."""
    wanted = set()
    seen = set()
    queue = [(source, filename, folder)]
    while queue:
        source, filename, here = queue.pop()
        try:
            tree = ast.parse(source, filename)
        except (SyntaxError, ValueError, RecursionError):
            continue  # Reported properly when the program runs.
        imports = _Imports()
        imports.visit(tree)
        for level, name in imports.found:
            base = folder
            if level:
                base = here
                for _ in range(level - 1):
                    base = os.path.dirname(base)
            files = _local_files(base, name)
            for file in files:
                if file not in seen:
                    seen.add(file)
                    with open(file, "rb") as handle:
                        queue.append((handle.read(), file, os.path.dirname(file)))
            top = name.partition(".")[0]
            if files or level or top in sys.stdlib_module_names or os.path.isdir(f"{base}/{top}"):
                continue
            package = _package_for(name)
            if package:
                wanted.add(package)
    return to_js(sorted(wanted))


class _PackageFinder:
    """Fetches packages for imports nobody saw coming, as in the interactive mode."""

    @staticmethod
    def find_spec(name, path=None, target=None):
        if path is not None or name in sys.stdlib_module_names or not can_run_sync():
            return None
        package = _package_for(name)
        if not package or not _imported_by_project():
            return None
        _wait_for(host.install(to_js([package])))
        importlib.invalidate_caches()
        return PathFinder.find_spec(name)


def _imported_by_project():
    """Packages probe for optional ones. Only the program's own imports count."""
    frame = sys._getframe(2)
    while frame and "importlib" in frame.f_code.co_filename:
        frame = frame.f_back
    name = frame.f_code.co_filename if frame else ""
    return name.startswith((ROOT, "<"))


# --- Errors -----------------------------------------------------------------


def _shown(filename):
    """Project files under the names the rest of DuckCode uses for them."""
    if filename.startswith(f"{ROOT}/"):
        return filename[len(ROOT) :]
    return filename


def _clean(error):
    """Removes our own frames, in chained and grouped exceptions too."""
    todo, done = [error], set()
    while todo:
        item = todo.pop()
        if item is None or id(item) in done:
            continue
        done.add(id(item))
        item.stack[:] = [f for f in item.stack if not f.filename.startswith(_INTERNAL)]
        for frame in item.stack:
            frame.line  # Looks the source up while the name is still the real one.
        todo += [item.__cause__, item.__context__, *(item.exceptions or [])]


def _rename(error):
    todo, done = [error], set()
    while todo:
        item = todo.pop()
        if item is None or id(item) in done:
            continue
        done.add(id(item))
        for frame in item.stack:
            frame.filename = _shown(frame.filename)
        if isinstance(getattr(item, "filename", None), str):
            item.filename = _shown(item.filename)
        todo += [item.__cause__, item.__context__, *(item.exceptions or [])]


def _utf16(text):
    return len(text.encode("utf-16-le", "surrogatepass")) // 2


def _column(line, offset):
    """Python counts columns in UTF-8 bytes, editors in UTF-16 units. From 1."""
    return _utf16(line.encode("utf-8", "replace")[:offset].decode("utf-8", "replace")) + 1


def _report_place(error, summary, message):
    if isinstance(error, SyntaxError) and summary.filename and summary.lineno:
        path, line, end_line = summary.filename, int(summary.lineno), summary.end_lineno
        text = summary.text or ""
        column = _utf16(text[: max(0, (summary.offset or 1) - 1)]) + 1
        end = summary.end_offset
        end_column = _utf16(text[: end - 1]) + 1 if end and end > 0 and end_line == line else None
    else:
        frames = [frame for frame in summary.stack if frame.filename.startswith(ROOT)]
        if not frames:
            return
        frame = frames[-1]
        path, line, end_line = frame.filename, frame.lineno, frame.end_lineno
        source = linecache.getline(path, line)
        column = _column(source, frame.colno or 0)
        last = linecache.getline(path, end_line or line)
        end_column = _column(last, frame.end_colno) if frame.end_colno else None
    if path.startswith(f"{ROOT}/"):
        host.diagnostic(_shown(path), line, column, end_line, end_column, message)


def _hint(error):
    if isinstance(error, ModuleNotFoundError) and error.name:
        top = error.name.partition(".")[0]
        if top in sys.stdlib_module_names:
            reason = _HINTS.get(top, "It depends on things only an operating system has.")
            return f"“{top}” is part of Python, but it can’t work in a browser. {reason}"
        if _package_for(error.name) is None:
            return (
                f"DuckCode can install packages of the Pyodide collection, and “{top}” isn’t one of them. "
                "Type pip list to see what is available."
            )
    network = ("URLError", "ConnectionError", "NameResolutionError", "MaxRetryError", "JsException", "OSError")
    if not host.network and type(error).__name__ in network and _is_about_network(error):
        return "Network access is off for this project. You can turn it on in the project’s settings."
    return None


def _is_about_network(error):
    text = str(error).lower()
    words = ("failed to fetch", "networkerror", "load failed", "urlopen", "connection", "resolve", "max retries")
    return any(word in text for word in words)


def report(error):
    """Prints an uncaught exception like Python would, without our own frames."""
    try:
        _report(error)
    except Exception:
        # A program can break the modules this depends on.
        print(f"{type(error).__name__}: {error}", file=sys.__stderr__)


def _report(error):
    if error.__traceback__ and not hasattr(error, "_PYODIDE_ADDED_NOTE"):
        # Keeps Pyodide from adding advice that is meant for web developers.
        try:
            error._PYODIDE_ADDED_NOTE = True
        except AttributeError:
            pass
    summary = traceback.TracebackException.from_exception(error)
    _clean(summary)
    message = "".join(summary.format_exception_only()).strip().splitlines()
    _report_place(error, summary, message[-1] if message else type(error).__name__)
    _rename(summary)
    sys.stdout.flush()
    print("".join(summary.format()), end="", file=sys.stderr)
    hint = _hint(error)
    if hint:
        print(hint, file=sys.stderr)


def _exit_code(error):
    value = error.code
    if value is None:
        return 0
    if isinstance(value, int):
        return value & 0xFF
    print(value, file=sys.stderr)
    return 1


# --- Running ----------------------------------------------------------------

# Every Python loads these before the program, so a project can't replace them.
_CORE = {"abc", "codecs", "encodings", "genericpath", "importlib", "io", "os", "posixpath", "site", "stat", "zipimport"}


def _make_way_for(folder):
    """Lets project files take the place of library modules of the same name."""
    for entry in os.scandir(folder):
        name = entry.name.removesuffix(".py")
        if entry.is_dir():
            is_module = os.path.isfile(f"{entry.path}/__init__.py")
        else:
            is_module = name != entry.name
        if not is_module or name in _CORE or name in sys.builtin_module_names:
            continue
        for loaded in [key for key in sys.modules if key == name or key.startswith(f"{name}.")]:
            del sys.modules[loaded]


def prepare(javascript, argv, folder):
    """Everything that has to be in place before a program starts."""
    global host
    host = javascript
    # Every interpreter starts from the same memory, so the seed is the same too.
    random.seed()
    sys.dont_write_bytecode = True
    sys.argv = list(argv)
    sys.path[0] = folder
    _make_way_for(folder or ".")
    sys.stdin = io.TextIOWrapper(io.BufferedReader(_Keyboard()), encoding="utf-8", errors="surrogateescape")
    sys.stdin.mode = "r"
    sys.stdout.reconfigure(line_buffering=True, errors="replace")
    sys.stderr.reconfigure(line_buffering=True, errors="backslashreplace")
    sys.meta_path.append(_PackageFinder)
    time.sleep = _sleep
    os.environ.update(TERM="xterm-256color", MPLBACKEND="module://_duckcode_figures", PAGER="cat")
    os.environ.pop("PYTHONINSPECT", None)


def _new_main(filename):
    module = types.ModuleType("__main__")
    module.__builtins__ = builtins
    if filename:
        module.__file__ = filename
        module.__cached__ = None
    sys.modules["__main__"] = module
    return module.__dict__


def _guard(work):
    """Runs something and turns however it ends into an exit code."""
    try:
        work()
        return 0
    except SystemExit as error:
        return _exit_code(error)
    except BaseException as error:
        report(error)
        return 1


def _finish(exit_code):
    late = _guard(atexit._run_exitfuncs)
    sys.stdout.flush()
    sys.stderr.flush()
    return exit_code or late


def run(source, filename, is_file, debug=None):
    namespace = _new_main(filename if is_file else None)
    if not is_file:
        # So that tracebacks can quote code that isn't in any file.
        lines = source.splitlines(keepends=True)
        linecache.cache[filename] = (len(source), None, lines, filename)
    # Like in a normal Python, no event loop is running until the program starts one.
    if can_run_sync():
        asyncio._set_running_loop(None)
        asyncio.run = _asyncio_run
    return _finish(_guard(lambda: _execute(compile(source, filename, "exec", dont_inherit=True), namespace, debug)))


def _execute(code, namespace, debug):
    global debugger
    if debug is None:
        exec(code, namespace)
        return
    from _duckcode_debugger import Debugger

    debugger = Debugger(host, debug)
    try:
        debugger.run_program(code, namespace)
    finally:
        debugger = None


async def finish_tasks():
    """Without stack switching asyncio.run() can't wait, so its tasks are still open."""
    current = asyncio.current_task()
    while tasks := [task for task in asyncio.all_tasks() if task is not current]:
        for task in (await asyncio.wait(tasks))[0]:
            if not task.cancelled() and task.exception():
                report(task.exception())


class _Console(codelib.InteractiveConsole):
    def runcode(self, code):
        super().runcode(code)
        sys.stdout.flush()
        host.sync()

    def showtraceback(self):
        report(sys.exception())

    def showsyntaxerror(self, filename=None, **kwargs):
        report(sys.exception())


def interact():
    """The interactive mode, as in `python` without arguments."""
    console = _Console(_new_main(None))
    version = sys.version.partition(" ")[0]
    print(f"Python {version} on WebAssembly. Type exit() or press Ctrl+D to leave.")
    return _finish(_guard(lambda: console.interact(banner="", exitmsg="")))
