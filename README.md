# Traditional Chinese Patterns · Cloud Scrolls

**An Immersive Interactive Platform**

[**Launch the demo**](https://wujiaming151.github.io/immersive-interactive-platform-for-traditional-chinese-patterns/) · Chinese interface · Chrome or Edge on desktop recommended

## Project Overview

The platform uses rubbings of circular roof-tile ends from the Qin and Han dynasties to explore cloud scroll motifs in four stages — **extract, recompose, explore, and apply**. You can arrange individual scrolls into a new pattern, trace them back to the original rubbing, and see how they fit the contours of a three-dimensional object.

## Design Concept

The study traces cloud motifs from the pre-Qin period through the Tang and Song dynasties. Their meanings shifted over time. In Han art, for example, clouds could evoke the human aspiration to ascend to the heavens.

Drawing on Erwin Panofsky’s approach to interpreting images, the project connects **form, arrangement, and cultural meaning**. The editor preserves the distinctive curves of each scroll while letting you change the rhythm of the composition. A virtual flashlight reveals each built-in motif’s name and source, keeping its connection to the original object visible as you redesign it.

![Gold cloud scrolls arranged around a three-scroll center](docs/compose.png)

*Twelve scrolls surround a three-scroll center. Changing the ring radius alters the spacing while preserving each curve.*

## Core Features

| Stage | What you can do |
| --- | --- |
| Extract | Choose from six elements isolated from the rubbings — a three-scroll center, a lattice center, and four spirals with connecting arcs. Import a drawing, rubbing, or silhouette for automatic segmentation. Missing sources are marked as unknown. |
| Recompose | Choose or draw an outline. Arrange motifs at equal intervals on up to five concentric contours, including the center. Adjust the motif, radius, count (1–24), scale, and rotation for each ring. |
| Explore | Sweep the light over scattered particles to bring the pattern into focus. Pause over a motif for about one second to reveal its name and source. |
| Apply | Place the pattern on a roof-tile end, rectangular bronze ding, jar, bowl, pitcher, or imported model. Try a central design, repeating band, or framed panels. Adjust particle density, size, and color. |

![Circular composition, flat line drawing, and decorated pottery jar shown together](docs/vessel.png)

*The scrolls form a band around the jar’s shoulder. As you illuminate the vessel, the corresponding part of the flat pattern lights up too.*

**Save and export** — Save locally in your browser, export an editable JSON design, capture a screenshot, or download a GLB point cloud.

## Gesture Controls

Enable the camera in flashlight mode. With two hands, left and right refer to **positions on the screen**.

| Hand position | Gesture | Effect |
| --- | --- | --- |
| One hand, either side | Move your hand | Aim the light |
| One hand, either side | Open your palm or make a fist | Widen or narrow the beam |
| Two hands, screen left | Close your hand, then reopen it | Zoom out, then return to the original size |
| Two hands, screen right | Move your hand and vary how far it opens | Aim the light and adjust the beam width |
| Two hands, screen right | Pinch thumb and index finger together, keep the other fingers extended, and drag | Rotate the view. Release to hold the angle. |

## Mouse Controls

You can explore the pattern without a camera.

| Action | Effect |
| --- | --- |
| Move the pointer | Aim the light |
| Hover over a motif for about one second | Reveal its name and source |
| Scroll the wheel | Zoom in or out |
| Click and drag | Rotate the view |

## Running Locally

Open the project folder in VS Code and launch `index.html` with Live Server. For custom 3D models, use GLB, OBJ, or a self-contained glTF file. External `.bin` files are unsupported.

## Technology and Privacy

HTML, CSS, JavaScript, and Canvas 2D power the editor and particle animation. You choose and arrange the motifs. MediaPipe Hand Landmarker tracks 21 points per hand in your browser to control the light, zoom, and rotation. The tracking library and model require an internet connection. Camera frames stay on your device.

Saved designs are local to your browser. Export a JSON copy before clearing browser data or switching devices.

## Scope and Limitations

The six built-in elements come from a single page of rubbings. Their curvature is fixed. Lighting and camera quality can affect hand tracking.

## Research and Credits

**Author** — Jiamin Wu

**Related paper** — *A Study of the Design Translation of Cloud Scroll Motifs from a Semiotic Perspective*.

**Rubbing source** — Tian Yaqi and Sun Zhouyong, *Chuantou Qiankun: Shaanxi Gudai Wadang*, Shaanxi People's Publishing House, 2016, p. 54. The built-in motifs were extracted from this rubbing for study and experimentation.
