"""Matplotlib backend: plt.show() hands every open figure to DuckCode as a picture."""

import io

import _duckcode
from matplotlib._pylab_helpers import Gcf
from matplotlib.backend_bases import FigureManagerBase
from matplotlib.backends.backend_agg import FigureCanvasAgg
from pyodide.ffi import to_js

# Sharp on dense screens. The browser scales it down elsewhere.
_SCALE = 2


class FigureManager(FigureManagerBase):
    def show(self):
        figure = self.canvas.figure
        picture = io.BytesIO()
        figure.savefig(picture, format="png", dpi=figure.dpi * _SCALE)
        _duckcode.host.image(to_js(picture.getvalue()), self._title())

    @classmethod
    def pyplot_show(cls, *, block=None):
        for manager in Gcf.get_all_fig_managers():
            manager.show()
        Gcf.destroy_all()

    def _title(self):
        figure = self.canvas.figure
        titles = [figure.get_suptitle(), *(axes.get_title() for axes in figure.axes)]
        return next((title for title in titles if title), f"Figure {self.num}")


class FigureCanvas(FigureCanvasAgg):
    manager_class = FigureManager
