Name the front of this game object's model: {{brief}}

The run hands you its four sides in one picture (`shot`): the views named front, right, back and left, the model turned under one camera. The game shows a model facing its front, so the view that shows its front is the turn it needs.

1. Open the picture and look at each view. The front is the side a player meets first, the side the concept was painted from. A thing with a face of its own shows it there: a chest or a box its lock and lid's lip, a door its handle side, a sign or a machine its label or panel, a creature-like prop its eyes. A thing that is held (a sword, an axe, a staff, a tool, a gun) has as its front the side that faces the camera when the one holding it faces the camera: a blade shows its flat (never its edge), a gun its side with the grip down and the muzzle to one side, a staff or a tool its widest face. When the run began from a concept picture (its pick), that picture shows the front as it was meant: compare the views with it.
2. Hand in your answer as JSON, with the submit command the run printed, `--file front=<file.json>`:
   `{ "front": "left", "why": "the lock and the hasp face this way" }`
   `front` is the name of the view that shows the front: `front`, `right`, `back` or `left`. When no side reads as a front (a ball, a barrel, a crate the same on every side), answer `{ "front": null, "why": "..." }`: the model goes on as it came, and its pictures say its front was not confirmed.
3. The next step turns the model so that side faces forward, and the shot after it says the turn it made.
