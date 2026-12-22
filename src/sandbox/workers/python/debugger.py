"""The debugger. Only loaded when a program is started with breakpoints.

Python's own bdb does the stepping. Its monitoring backend switches itself off
for lines without a breakpoint, so programs keep almost their full speed. While
a program is paused, its stack is suspended and commands are handled on it.
"""

import bdb
import reprlib
import sys
import types
from collections import deque
from collections.abc import Mapping, Set

from _duckcode import ROOT, _shown, _wait_for
from js import Object
from pyodide import webloop
from pyodide.ffi import to_js

MAX_CHILDREN = 100
MAX_TEXT = 500

# Shown as they are. There is nothing to look into.
_PLAIN = (str, bytes, bytearray, int, float, complex, range, type(None), type, types.ModuleType)
_CALLABLE = (types.FunctionType, types.BuiltinFunctionType, types.MethodType, type)

_short = reprlib.Repr(maxlevel=3, maxlist=10, maxtuple=10, maxdict=8, maxset=10, maxstring=200, maxlong=80, maxother=200)


class Debugger(bdb.Bdb):
    def __init__(self, host, options):
        super().__init__(backend="monitoring")
        self._host = host
        self._stop_on_entry = options.stopOnEntry
        self._begun = False
        self._paused = False
        self._evaluating = False
        self._pauses = 0
        self._frames = {}
        self._values = {}
        self._next_value = 1
        self._lines = {}
        self._set_breakpoints(options.breakpoints, None)

    def run_program(self, code, namespace):
        schedule = webloop.scheduleCallback

        def schedule_and_catch_up(callback, delay):
            # Asynchronous programs wait here, not in _wait_for().
            self.catch_up(sys._getframe(1))
            schedule(callback, delay)

        webloop.scheduleCallback = schedule_and_catch_up
        try:
            self.run(code, namespace)
        except SystemExit:
            raise
        except BaseException as error:
            self._examine(error)
            raise

    # --- Breakpoints --------------------------------------------------------

    def catch_up(self, frame):
        """Adopts breakpoints that were changed while the program was busy or waiting."""
        breakpoints = self._host.takeBreakpoints()
        if breakpoints is not None and not self._paused:
            self._set_breakpoints(breakpoints, frame)

    def _set_breakpoints(self, breakpoints, frame):
        self.clear_all_breaks()
        for item in breakpoints:
            filename = ROOT + item.path
            line = self._executable_line(filename, item.line)
            if line:
                self.set_break(filename, line, cond=getattr(item, "condition", None) or None)
        if self._begun:
            self.restart_events()
            self._follow(frame, self.break_anywhere)

    def _executable_line(self, filename, line):
        """Comments and blank lines can't be stopped at. The next statement can."""
        if filename not in self._lines:
            found = set()
            try:
                with open(filename, "rb") as file:
                    todo = [compile(file.read(), filename, "exec", dont_inherit=True)]
            except (OSError, SyntaxError, ValueError):
                todo = []
            while todo:
                code = todo.pop()
                found.update(number for *_, number in code.co_lines() if number)
                todo += [item for item in code.co_consts if isinstance(item, types.CodeType)]
            self._lines[filename] = sorted(found)
        return next((number for number in self._lines[filename] if number >= line), None)

    # --- Where to stop ------------------------------------------------------

    def stop_here(self, frame):
        return _in_project(frame) and super().stop_here(frame)

    def do_clear(self, number):
        self.clear_bpbynumber(number)

    def user_line(self, frame):
        if self._evaluating:
            return
        while self._paused:
            # Another task of an asynchronous program is paused. One at a time.
            _wait_for(self._host.untilResumed())
        at_breakpoint = self.break_here(frame)
        first, self._begun = not self._begun, True
        if at_breakpoint:
            self._pause("breakpoint", self._stack(frame))
        elif not first:
            self._pause("step", self._stack(frame))
        elif self._stop_on_entry:
            self._pause("entry", self._stack(frame))
        else:
            self._go_on()

    def _go_on(self):
        # Like set_continue(), which would switch the debugger off when there are
        # no breakpoints left. New ones may follow.
        self._set_stopinfo(self.botframe, None, -1)

    def _step_out(self, frame):
        target = frame.f_back
        while target and not _in_project(target):
            target = target.f_back
        if target:
            self._set_stopinfo(target, frame)
        else:
            self._go_on()

    def _follow(self, frame, wanted=lambda frame: True):
        """Makes sure that stopping works in functions that are already running."""
        lowest = frame
        while frame and frame is not self.botframe:
            if _in_project(frame) and wanted(frame):
                frame.f_trace = self.trace_dispatch
            frame = frame.f_back
        if lowest:
            self.monitoring_tracer.update_local_events(lowest)

    # --- Pausing ------------------------------------------------------------

    @staticmethod
    def _stack(frame):
        stack = []
        while frame:
            stack.append((frame, frame.f_lineno))
            frame = frame.f_back
        return stack

    def _examine(self, error):
        """An uncaught error is worth a look before the program ends."""
        stack = []
        trace = error.__traceback__
        while trace:
            stack.insert(0, (trace.tb_frame, trace.tb_lineno))
            trace = trace.tb_next
        self._pause("exception", stack, f"{type(error).__name__}: {error}")

    def _pause(self, reason, stack, message=None):
        stack = [(frame, line) for frame, line in stack if _in_project(frame)]
        if not stack:
            return
        self._pauses += 1
        # Numbers are never used twice, so nobody can mistake one pause for another.
        first = self._pauses * 1000
        self._frames = {first + index: frame for index, (frame, _) in enumerate(stack[:500])}
        described = [
            {"id": first + index, "name": _function_name(frame), "path": _shown(frame.f_code.co_filename), "line": line}
            for index, (frame, line) in enumerate(stack[:500])
        ]
        frame = stack[0][0]
        self._paused = True
        try:
            sys.stdout.flush()
            sys.stderr.flush()
            self._host.paused(reason, message, to_js(described, dict_converter=Object.fromEntries))
            while True:
                command = _wait_for(self._host.nextCommand())
                if self._handle(command, frame, reason == "exception"):
                    break
        finally:
            self._paused = False
            self._frames = {}
            self._values = {}
            self._host.resumed()

    def _handle(self, command, frame, is_over):
        """Carries out one command. Returns True when the program should go on."""
        name = command.name
        if name in ("resume", "stepOver", "stepInto", "stepOut"):
            if is_over:
                return True  # After an uncaught error there is nowhere to step to.
            self._follow(frame)
            if name == "stepOver":
                self.set_next(frame)
            elif name == "stepInto":
                self.set_step()
            elif name == "stepOut":
                self._step_out(frame)
            else:
                self._go_on()
            return True
        if name == "breakpoints":
            self._set_breakpoints(command.params, frame)
            return False
        self._evaluating = True
        try:
            answer = getattr(self, f"_answer_{name}")(command.params)
            self._host.answer(command.id, True, to_js(answer, dict_converter=Object.fromEntries))
        except BaseException as error:
            self._host.answer(command.id, False, f"{type(error).__name__}: {error}")
        finally:
            self._evaluating = False
        return False

    # --- Looking around -----------------------------------------------------

    def _answer_scopes(self, params):
        frame = self._frames[params]
        scopes = []
        if frame.f_code.co_name != "<module>":
            scopes.append({"name": "Local", "variables": self._variables(frame.f_locals, everything=True)})
        scopes.append({"name": "Global", "variables": self._variables(frame.f_globals, everything=False)})
        return scopes

    def _answer_children(self, params):
        return self._children(self._values[params])

    def _answer_evaluate(self, params):
        frame = self._frames[params.frameId]
        source = params.expression.strip()
        try:
            code = compile(source, "<debugger>", "eval")
        except SyntaxError:
            exec(compile(source, "<debugger>", "exec"), frame.f_globals, frame.f_locals)
            return self._describe(source, None)
        return self._describe(source, eval(code, frame.f_globals, frame.f_locals))

    def _variables(self, namespace, everything):
        """Imports, functions and classes would only hide a module's data."""
        return [
            self._describe(name, value)
            for name, value in list(namespace.items())
            if not name.startswith((".", "__")) and (everything or not isinstance(value, (*_CALLABLE, types.ModuleType)))
        ]

    def _describe(self, name, value):
        described = {"name": str(name), "type": type(value).__name__, "value": _text_of(value)}
        if self._has_children(value):
            described["ref"] = self._next_value
            self._values[self._next_value] = value
            self._next_value += 1
        return described

    @staticmethod
    def _has_children(value):
        if isinstance(value, (*_PLAIN, *_CALLABLE)):
            return False
        if isinstance(value, (Mapping, list, tuple, Set, deque)) or _is_array(value):
            return len(value) > 0
        return bool(getattr(value, "__dict__", None) or getattr(type(value), "__slots__", None))

    def _children(self, value):
        if isinstance(value, Mapping):
            pairs = ((_text_of(key), item) for key, item in value.items())
        elif isinstance(value, tuple) and hasattr(value, "_fields"):
            pairs = zip(value._fields, value)
        elif isinstance(value, (list, tuple, Set, deque)) or _is_array(value):
            pairs = ((f"[{index}]", item) for index, item in enumerate(value))
        else:
            pairs = _attributes(value)
        children = []
        for name, item in pairs:
            if len(children) == MAX_CHILDREN:
                total = len(value) if hasattr(value, "__len__") else None
                rest = f"{total - MAX_CHILDREN} more" if total else "and more"
                return [*children, {"name": "…", "type": "", "value": rest}]
            children.append(self._describe(name, item))
        return children


def _in_project(frame):
    return frame.f_code.co_filename.startswith(f"{ROOT}/")


def _function_name(frame):
    name = frame.f_code.co_qualname
    return "main program" if name == "<module>" and frame.f_globals.get("__name__") == "__main__" else name


def _is_array(value):
    """NumPy arrays, without importing NumPy to find out."""
    return type(value).__module__ == "numpy" and getattr(value, "ndim", 0) > 0


def _attributes(value):
    seen = dict(getattr(value, "__dict__", {}))
    for kind in type(value).__mro__:
        slots = kind.__dict__.get("__slots__", ())
        for name in (slots,) if isinstance(slots, str) else slots:
            if name not in ("__dict__", "__weakref__") and hasattr(value, name):
                seen.setdefault(name, getattr(value, name))
    return iter(seen.items())


def _text_of(value):
    """A short text for any value, also for objects that fail to describe themselves."""
    try:
        if type(value).__repr__ is object.__repr__:
            return f"{type(value).__name__} object"
        text = _short.repr(value)
    except Exception as error:
        return f"<{type(value).__name__}, its __repr__ failed: {type(error).__name__}>"
    return text if len(text) <= MAX_TEXT else f"{text[:MAX_TEXT]}…"
