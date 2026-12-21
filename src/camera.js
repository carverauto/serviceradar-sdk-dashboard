// `@carverauto/serviceradar-dashboard-sdk/camera`: live streams, camera sets,
// the live budget, the budget-aware grid, and host-rendered walls, playback
// and posters.

export {
  CAMERA_STATES,
  CameraTile,
  DEFAULT_MAX_CAMERA_TILES,
  cameraKey,
  cameraStateLabel,
  createCameraStreamController,
  useCameraAvailable,
  useCameraStream,
} from "./camera-stream.js"

export {
  CAMERA_RECORDINGS_VIEW_CAPABILITY,
  CAMERA_SNAPSHOT_VIEW_CAPABILITY,
  CAMERA_STREAM_VIEW_CAPABILITY,
  CAMERA_VIEW_STATES,
  CameraPlayback,
  CameraPoster,
  CameraWall,
  cameraPlaybackRange,
  cameraViewStateLabel,
  createCameraViewController,
  useCameraPlayback,
  useCameraPlaybackAvailable,
  useCameraPoster,
  useCameraSnapshotAvailable,
  useCameraWall,
} from "./camera-host.js"

export {
  DEFAULT_CAMERA_PAGE_SIZE,
  cameraSetRequest,
  createCameraSetPager,
  readCameraLiveBudget,
  useCameraLiveBudget,
  useCameraSet,
} from "./camera-set.js"

export {DEFAULT_RELEASE_GRACE_MS, createLiveAdmission} from "./camera-admission.js"
export {CameraGrid, cameraGridColumns, cameraLiveEligible} from "./camera-grid.js"
