Name the front of this game animal's model: {{brief}}

The run hands you its four sides in one picture (`shot`): the views named front, right, back and left, the model turned under one camera. The game, the rig and the clips all take an animal facing its front, so the view its head looks out of is the turn it needs.

1. Open the picture and look at each view. The front is the side its face and nose look out of, with its tail behind it; a view that shows its flank is a side, not the front. When the run began from a concept picture (its pick), that picture shows the animal three quarters from the front: compare the views with it.
2. Hand in your answer as JSON, with the submit command the run printed, `--file front=<file.json>`:
   `{ "front": "front", "why": "the face looks out of this view, the tail is behind" }`
   `front` is the name of the view that shows the front: `front`, `right`, `back` or `left`. When no side reads as a front (a shape with no head), answer `{ "front": null, "why": "..." }`: the model goes on as it came, and its pictures say its front was not confirmed.
3. The next step turns the model so that side faces forward before it is rigged, and the shot at the end says the turn it made.
