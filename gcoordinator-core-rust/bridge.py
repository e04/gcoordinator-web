"""Python object and NumPy bindings for gcoordinator-core-rust."""

import json
import sys
from types import ModuleType
import numpy as np


def _install(call, render, defaults):
    global _call, _render, template_settings, _fields
    _call, _render = call, render
    schema = json.loads(defaults)
    template_settings, _fields = schema["template"], schema["fields"]

    # Preserve public import paths without importing another distribution.
    def module(name, **attrs):
        m = ModuleType(__name__ + "." + name)
        m.__dict__.update(attrs)
        sys.modules[m.__name__] = m
        return m

    global \
        settings, \
        path_generator, \
        path_transformer, \
        gcode_generator, \
        infill_generator, \
        kinematics
    settings = module(
        "settings",
        get_settings=get_settings,
        set_settings=set_settings,
        template_settings=template_settings,
        get_default_settings=get_default_settings,
    )
    path_generator = module(
        "path_generator",
        Path=Path,
        PathList=PathList,
        flatten_path_list=flatten_path_list,
        **_machines,
    )
    path_transformer = module("path_transformer", Transform=Transform)
    gcode_generator = module("gcode_generator", GCode=GCode)
    infill_generator = module(
        "infill_generator", line_infill=line_infill, gyroid_infill=gyroid_infill
    )
    module("gui_export", gui_export=gui_export)
    kinematics = module("kinematics")
    for key, cls in zip(
        ("base", "cartesian", "nozzle_tilt", "bed_rotate", "bed_tilt_bc"),
        (Kinematics, *_machines.values()),
    ):
        setattr(
            kinematics,
            "kin_" + key,
            module("kinematics.kin_" + key, **{cls.__name__: cls}),
        )


def _compute(name, data, *args):
    result = _call(name, np.ascontiguousarray(data, dtype=np.float64), *args)
    if result is None:
        raise ValueError(f"Invalid input for {name}")
    return np.frombuffer(result.to_py(), dtype=np.float64)


_current = None


def set_settings(settings):
    global _current
    _current = settings


def get_settings():
    return template_settings if _current is None else _current


def get_default_settings(settings):
    return {
        name: settings["Print"][section][key]
        for name, (section, key) in _fields.items()
    }


def gui_export(full_object):
    print(
        "gui_export is not supported. Instead, store it in a global variable named `full_object`."
    )


class Path:
    def __init__(self, x, y, z, rot=None, tilt=None, **kwargs):
        self.settings = get_settings()
        self.kinematics = self.settings["Hardware"]["kinematics"]
        self.x, self.y, self.z = map(np.array, (x, y, z))
        self.rot = np.zeros_like(self.x) if rot is None else np.array(rot)
        self.tilt = np.zeros_like(self.x) if tilt is None else np.array(tilt)
        self.before_gcode = self.after_gcode = None
        _machines[self.kinematics].update_attrs(self)
        self.optional_settings = kwargs
        self.apply_default_settings()
        self.apply_optional_settings()

    def apply_default_settings(self):
        for key in _fields:
            setattr(self, key, None)

    def apply_optional_settings(self):
        for key, value in self.optional_settings.items():
            setattr(self, key, value)


class PathList:
    def __init__(self, paths):
        self.paths = paths
        self.index = 0
        if len(paths):
            self.sort_paths()

    def __setattr__(self, name, value):
        if name in ("paths", "index"):
            object.__setattr__(self, name, value)
            return
        for p in self.paths:
            if hasattr(p, name):
                setattr(p, name, value)
            else:
                object.__setattr__(self, name, value)

    def __iter__(self):
        return self

    def __next__(self):
        if self.index >= len(self.paths):
            raise StopIteration
        self.index += 1
        return self.paths[self.index - 1]

    def sort_paths(self):
        if len(self.paths):
            order = _compute(
                "sort_paths", [(p.start_coord, p.end_coord) for p in self.paths]
            )
            self.paths = [self.paths[int(i)] for i in order]


def flatten_path_list(full_object):
    result = []
    for item in full_object:
        if isinstance(item, PathList):
            result.extend(flatten_path_list(item.paths))
        elif isinstance(item, Path):
            result.append(item)
    return result


class Kinematics:
    mode = 0
    PRE_MOVE_DIV = 10

    @classmethod
    def load_settings(cls):
        if not cls.mode:
            return
        try:
            with open(".temp_config.json") as file:
                source = json.load(file)
        except (OSError, ValueError):
            source = template_settings
        for key, value in source["Kinematics"][cls.__name__].items():
            if key in (
                "tilt_code",
                "rot_code",
                "tilt_offset",
                "rot_offset",
                "div_distance",
            ):
                setattr(cls, key, value)

    @classmethod
    def update_attrs(cls, path):
        axes = (path.x, path.y, path.z)
        if not len(path.x):
            raise IndexError("Empty path")
        if cls.mode < 2:
            data = _compute("path_coords", np.stack(axes)).reshape(-1, 3)
            path.coords = data.astype(np.result_type(*axes), copy=False)
            path.center = np.array([np.mean(a) for a in axes])
            path.norms = [(0, 0, 1)] * len(data)
        if cls.mode:
            cls.load_settings()
            rows = _compute(
                "kinematics",
                np.column_stack((*axes, path.rot, path.tilt)),
                cls.mode,
                getattr(cls, "div_distance", 1),
                cls.PRE_MOVE_DIV,
            )
            if cls.mode >= 2:
                size = len(rows) - len(path.x) + 1
                path.sub_segment_cnt = rows[size:].astype(int).tolist()
                rows = rows[:size]
            rows = rows.reshape(-1, 6)
            path.norms = list(map(tuple, rows[:, 3:]))
            if cls.mode >= 2:
                path.coords = list(map(tuple, rows[:, :3]))
                path.center = tuple(
                    np.add.accumulate(rows[:, :3], axis=0)[-1] / len(rows)
                )
        path.start_coord, path.end_coord = path.coords[0], path.coords[-1]

    @classmethod
    def calculate_extrusion(cls, path):
        counts = (
            path.sub_segment_cnt if cls.mode >= 2 else np.ones(len(path.coords) - 1)
        )
        return _compute(
            "path_extrusion",
            np.concatenate((counts, np.ravel(path.coords))),
            len(counts),
            cls.mode,
            path.nozzle_diameter,
            path.layer_height,
            path.filament_diameter,
            1 if cls.mode >= 2 else path.extrusion_multiplier,
        )

    @classmethod
    def generate_gcode_of_path(cls, path):
        return _job("print", [path], {})


class Cartesian(Kinematics):
    pass


class NozzleTilt(Kinematics):
    mode = 1


class BedRotate(Kinematics):
    mode = 2


class BedTiltBC(Kinematics):
    mode = 3


_machines = {cls.__name__: cls for cls in (Cartesian, NozzleTilt, BedRotate, BedTiltBC)}


def _temperatures(source):
    return [
        str(source.get(key))
        for key in ("nozzle_temperature", "bed_temperature", "fan_speed")
    ]


def _job(action, paths, defaults):
    # Keep mutable Path arrays authoritative. Distance coordinates and print
    # coordinates can be edited independently after construction.
    meta = []
    arrays = []
    printing = action in ("generate", "body", "print")
    for p in paths:
        machine = _machines[p.kinematics]
        s = dict(
            travel=str(p.travel_speed),
            temperatures=_temperatures(vars(p)),
            retraction=bool(p.retraction),
            retraction_distance=str(p.retraction_distance),
            unretraction_distance=str(p.unretraction_distance),
            z_hop=bool(p.z_hop),
            z_hop_distance=str(p.z_hop_distance),
        )
        if printing:
            s.update(
                speed=str(p.print_speed),
                mode=machine.mode,
                origin=[float(p.x_origin), float(p.y_origin)],
                height=float(p.layer_height),
                nozzle=float(p.nozzle_diameter),
                filament=float(p.filament_diameter),
                multiplier=float(p.extrusion_multiplier) if machine.mode < 2 else 1,
                single=np.asarray(p.coords).dtype == np.float32,
                x_single=np.asarray(p.x).dtype == np.float32,
                y_single=np.asarray(p.y).dtype == np.float32,
            )
            if machine.mode:
                machine.load_settings()
                s.update(rot=machine.rot_code, rot_offset=machine.rot_offset)
                if machine.mode != 2:
                    s.update(tilt=machine.tilt_code, tilt_offset=machine.tilt_offset)
            # Cartesian paths do not require rotation or tilt arrays.
            axes = (p.x, p.y, p.z, p.rot, p.tilt) if machine.mode else (p.x, p.y, p.z)
            arrays.extend((np.column_stack(axes).ravel(), np.ravel(p.coords)))
            if machine.mode >= 2:
                arrays.append(np.asarray(p.sub_segment_cnt))
        axes = (p.x, p.y, p.z)
        first = [""] * 3
        if not meta and action in ("generate", "body", "approach"):
            first = [str(p.x[0] + p.x_origin), str(p.y[0] + p.y_origin), str(p.z[0])]
        meta.append(
            dict(
                settings=s,
                n=len(p.x),
                coords=len(p.coords),
                first=first,
                start=[float(a[0]) for a in axes],
                end=[float(a[-1]) for a in axes],
            )
        )
    data = np.concatenate(arrays, dtype=np.float64) if arrays else np.empty(0)
    spec = json.dumps(
        dict(action=action, defaults=_temperatures(defaults), paths=meta),
        allow_nan=False,
    )
    result = _render(spec, data)
    if result is None:
        raise ValueError("Invalid path, settings or non-finite G-code")
    return bytes(result.to_py()).decode()


class GCode:
    def __init__(self, full_object):
        self.full_object = flatten_path_list(full_object)
        self.settings = get_settings()
        self.default_settings = get_default_settings(self.settings)
        self.apply_defaults_to_instances(self.full_object, self.default_settings)
        self.gcode = ""

    def apply_defaults_to_instances(self, full_object, default_settings):
        for p in full_object:
            for key, value in default_settings.items():
                if getattr(p, key) is None:
                    setattr(p, key, value)

    def generate(self):
        if not self.full_object:
            raise IndexError("list index out of range")
        self.gcode = _job("generate", self.full_object, self.default_settings)
        return self.gcode

    def generate_gcode(self):
        self.gcode += _job("body", self.full_object, self.default_settings)

    def print_path(self, path):
        self.gcode += _job("print", [path], self.default_settings)

    def travel_from_path_to_path(self, curr_path, next_path):
        self.gcode += _job("travel", [curr_path, next_path], self.default_settings)

    def travel_to_first_point(self, first_path):
        self.gcode += _job("approach", [first_path], self.default_settings)

    def set_initial_settings(self):
        self.gcode += _job("header", [], self.default_settings)

    def apply_path_settings(self, path):
        self.gcode += _job("apply", [path], self.default_settings)

    def extrusion_calculator(self, path):
        return Cartesian.calculate_extrusion(path)


class Transform:
    @staticmethod
    def _transform(kind, xyz, params):
        data = np.concatenate((np.pad(params, (0, 12 - len(params))), np.ravel(xyz)))
        return Path(*_compute("transform", data, kind).reshape(-1, 3).T)

    @staticmethod
    def stretch(path, x_stretch_ratio, y_stretch_ratio, z_stretch_ratio):
        return Transform._transform(
            0,
            np.column_stack((path.x, path.y, path.z)),
            [x_stretch_ratio, y_stretch_ratio, z_stretch_ratio],
        )

    @staticmethod
    def rotate_xy(path, theta):
        return Transform._transform(
            1, np.column_stack((path.x, path.y, path.z)), [theta]
        )

    @staticmethod
    def move(arg, x=0.0, y=0.0, z=0.0, roll=0.0, pitch=0.0, yaw=0.0):
        if isinstance(arg, Path):
            return Transform.move_path(arg, x, y, z, roll, pitch, yaw)
        if isinstance(arg, PathList):
            return Transform.move_pathlist(arg, x, y, z, roll, pitch, yaw)

    @staticmethod
    def move_path(path, x=0.0, y=0.0, z=0.0, roll=0.0, pitch=0.0, yaw=0.0):
        return Transform._transform(2, path.coords, [x, y, z, roll, pitch, yaw])

    @staticmethod
    def move_pathlist(pathlist, x=0, y=0, z=0, roll=0, pitch=0, yaw=0):
        return PathList(
            [Transform.move_path(p, x, y, z, roll, pitch, yaw) for p in pathlist.paths]
        )

    @staticmethod
    def offset(path, offset_distance):
        p = path.coords
        data = _compute("offset", p, offset_distance, int(np.allclose(p[0], p[-1])))
        return Path(*data.reshape(-1, 3).T)


def _paths(path):
    if isinstance(path, Path):
        return [path]
    if isinstance(path, PathList):
        return path.paths
    raise TypeError("path must be a Path or PathList object")


def line_infill(path, infill_distance=1, angle=np.pi / 4):
    paths = _paths(path)
    if paths and infill_distance <= 0:
        raise ValueError("infill_distance must be positive")
    edges = []
    for p in paths:
        if len(p.x) < 2:
            continue
        xy = np.column_stack((p.x, p.y))
        if len(xy) > 2:
            xy = np.vstack((xy, xy[0]))
        edges.append(np.column_stack((xy[:-1], xy[1:])))
    if not edges:
        return PathList([])
    data = _compute(
        "line_infill",
        np.vstack(edges),
        infill_distance,
        angle,
    )
    z = np.full(2, paths[0].center[2])
    return PathList([Path(*pair.T, z) for pair in data.reshape(-1, 2, 2)])


def gyroid_infill(path, infill_distance=1, value=0):
    paths = _paths(path)
    if not infill_distance:
        raise ValueError("infill_distance must be nonzero")
    edges = []
    for p in paths:
        polygon = np.column_stack((p.x, p.y))
        if len(polygon) < 3:
            continue
        if not np.allclose(polygon[0], polygon[-1]):
            polygon = np.vstack((polygon, polygon[0]))
        edges.append(np.column_stack((polygon[:-1], polygon[1:])).ravel())
    if not edges:
        return PathList([])

    z = paths[0].center[2]
    data = _compute("gyroid", np.concatenate(edges), z, infill_distance, value)
    result = []
    i = 0
    while i < len(data):
        n = int(data[i])
        end = i + 1 + 2 * n
        result.append(Path(*data[i + 1 : end].reshape(-1, 2).T, np.full(n, z)))
        i = end
    return PathList(result)
