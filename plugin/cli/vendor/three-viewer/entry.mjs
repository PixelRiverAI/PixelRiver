// The playtest window's 3D viewer: the parts of three.js it needs, published as one global when loaded.
import { ACESFilmicToneMapping, AnimationMixer, Box3, Clock, Color, LoadingManager, MathUtils, PerspectiveCamera, PMREMGenerator, Scene, Sphere, SRGBColorSpace, Vector3, WebGLRenderer, REVISION } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
globalThis.__pixelriverThree = Object.freeze({ ACESFilmicToneMapping, AnimationMixer, Box3, Clock, Color, LoadingManager, MathUtils, PerspectiveCamera, PMREMGenerator, Scene, Sphere, SRGBColorSpace, Vector3, WebGLRenderer, REVISION, GLTFLoader, OrbitControls, RoomEnvironment, MeshoptDecoder });
globalThis.dispatchEvent(new Event('pixelriver-three-ready'));
