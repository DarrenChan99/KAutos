<p align="center">
  <img src="docs/images/banner.webp" alt="KAutos: plan, simulate and export FTC autonomous routines" width="100%">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/React-19-a48cff" alt="React 19">
  <img src="https://img.shields.io/badge/TypeScript-7-a48cff" alt="TypeScript 7">
  <img src="https://img.shields.io/badge/Vite-8-a48cff" alt="Vite 8">
  <img src="https://img.shields.io/badge/Node-24-a48cff" alt="Node 24">
</p>

KAutos is a browser-based autonomous planner for the FTC game BIOBUZZ. Lay out a 30-second auto on the field, watch the simulated robot run it, fix the problems it finds, and export Java for the `kalipsorobotics` action framework.

There is no account and no server. Autos are stored in your browser and shared as files.

<p align="center">
  <img src="docs/images/playback.gif" alt="A simulated auto playing from the preload shot to the last shot" width="820">
</p>

## Contents

- [Features](#features)
- [Getting started](#getting-started)
- [Building an auto](#building-an-auto)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Development](#development)
- [Accuracy and limits](#accuracy-and-limits)

## Features

### Trip deck and timeline

Steps are grouped into trips, one for each cycle, and shown as a stack of glass cards. The front card lists its steps and start times. The timeline, field and cards all follow the same playhead.

<img src="docs/images/editor.webp" alt="The editor, with the field, the trip deck and the timeline">

### Curved paths

Draw a drive on the field, then shape each point as a straight line, a Bézier curve or a spline. The heading can be linear, constant or tangential, and the robot can drive a path backward. **Copy Java** copies a single drive to paste into any auto.

<img src="docs/images/curves.webp" alt="Editing a Bézier curve and its control points">

### Branches and outcomes

An auto can look at the HIVE and choose what to do next. KAutos works out the ways it can go, including missed shots and a camera that can't see the HIVE. Run any of them, or play them all in a row.

<img src="docs/images/outcomes.webp" alt="The list of outcomes, with the end time and points of each">

### Problem checks

KAutos flags collisions, shots into the wrong Cell, shots with no balls, steps that never run and more. Each problem says when it happens and how to fix it. Select one to jump to it.

<img src="docs/images/problems.webp" alt="The list of problems found in an auto">

### Java export

Preview the generated OpMode, then copy it or save it. Its numbers are at the top, and each branch has a method of its own. The same screen has the auto as `.kautos.json` for coding agents. Outstanding problems are listed beside the code.

<img src="docs/images/export.webp" alt="The export sheet with the generated Java">

### Guided start

A new auto starts with a short checklist: place the robot, add a step, draw its path, fix problems, export.

<img src="docs/images/start.webp" alt="Placing the robot on the field in a new auto">

### Also included

- **Auto library:** search, rename, duplicate and recover deleted autos.
- **Import and share:** import an auto from a `.kautos.json` file or from the Java that KAutos exported, also after you edited it by hand.
- **Pollen placement:** put loose balls on the field by hand.
- **Agent prompts:** copy a ready-made prompt that helps a coding agent add an auto to TeamCode, or turn an existing one into a KAutos file.
- **Settings:** change the driving, timing, robot and field numbers.

## Getting started

You need [Node.js](https://nodejs.org) 24.

```bash
git clone https://github.com/DarrenChan99/KAutos.git
cd KAutos
npm ci
npm run dev
```

Open the address Vite prints, usually <http://localhost:5173>.

## Building an auto

1. **Place the robot.** Choose an alliance, then click a start spot or drag the robot.
2. **Add steps.** Press <kbd>A</kbd> and choose one: drive, shoot, spin up early, intake, pivot, Flower, Flower arm, wait, look, branch or group.
3. **Draw the paths.** Use the pen tool to place a drive's points on the field.
4. **Play it.** Press <kbd>Space</kbd>, then open **to check** below the steps if it appears.
5. **Export.** Select **Export**, save the `.java` file and put it in the `kalipsorobotics/biobuzz` package.

## Keyboard shortcuts

On Windows and Linux, use <kbd>Ctrl</kbd> for <kbd>⌘</kbd> and <kbd>Alt</kbd> for <kbd>⌥</kbd>.

| Key | Action |
| --- | --- |
| <kbd>Space</kbd> | Play or pause |
| <kbd>←</kbd> <kbd>→</kbd> | Move 0.1 s |
| <kbd>A</kbd> | Add a step |
| <kbd>⌥</kbd> <kbd>↑</kbd> / <kbd>↓</kbd> | Move the selected step |
| <kbd>⌘</kbd> <kbd>D</kbd> | Duplicate the selected step |
| <kbd>Delete</kbd> | Delete the selected step or point |
| <kbd>⌘</kbd> <kbd>Z</kbd> | Undo (add <kbd>Shift</kbd> to redo) |
| <kbd>⌘</kbd> <kbd>E</kbd> | Export |
| <kbd>Esc</kbd> | Deselect |

## Development

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the development server |
| `npm test` | Runs the test suite |
| `npm run lint` | Checks the types |
| `npm run build` | Checks the types and builds the static site into `dist/` |
| `npm run compile-check -- <File.java>` | Compiles exported Java against the robot code |

`compile-check` needs a checkout of the robot code. Set `ROBOT_REPO` to its path if it isn't at `~/Robotics/FtcRobotController`.

```text
src/
├── model/    Project data, steps, dependencies, settings and undo history
├── field/    Field and robot geometry
├── sim/      Simulation, path following, collisions and outcomes
├── export/   Java generation
├── share/    Auto files and agent prompts
├── store/    The library in browser storage
└── ui/       React interface and styles
tests/        Unit tests, sample autos and expected Java
docs/         Design documents and images
```

The design is described in the [planner specification](docs/superpowers/specs/2026-12-21-kautos-auto-planner-design.md). It is the original plan, so some details have changed since.

## Accuracy and limits

- Path following is a port of the robot's own follower, checked in the tests against output recorded from the Java. Its constants are copied, so update `src/sim/pursuit.ts` when they change on the robot.
- The simulated robot moves as the real one was measured to: `MEASURED` in `src/sim/pursuit.ts` is fitted to its drive logs, and it coasts to a stop after a followPath drive. Only straight driving was measured. Strafing, turning and wheel slip are assumed, so leave some spare time, and test every auto on the field.
- KAutos reads Java only in the shape it exports: you can change the numbers and the chart, parts 1 and 2 of the file. For other autos, use the agent prompt that brings one into KAutos.
- A simulated shot ends with its feed. On the robot the stopper still has to close, so check **Leave as the feed ends** on the drive after a shot to have the robot do the same.
- Java holds what the robot does. Colors, notes, comments and simulator settings only survive in the `.kautos.json` file.
- Autos live in one browser. Clearing its site data deletes them, so save a file of anything important.
