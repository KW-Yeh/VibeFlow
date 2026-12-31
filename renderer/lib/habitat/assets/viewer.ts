import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'

import { geometryOf, texturesOf, type LoadedModel } from './models'

/** Pixels across the picture kept of a model. */
const PICTURE = 256

export interface Viewer {
  show(model: LoadedModel): void
  /** Radians about the thing. */
  turn(by: number): void
  /** PNG, seen through where there is nothing. */
  picture(): Promise<Blob>
  dispose(): void
}

/** One model by itself: before it is added, and for its picture. `ground`: a metre grid under it, for its size. */
export function createViewer(canvas: HTMLCanvasElement | OffscreenCanvas, ground: boolean): Viewer {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true })
  renderer.toneMapping = THREE.AgXToneMapping
  renderer.toneMappingExposure = 1.5
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(28, 1, 0.01, 400), sun = new THREE.DirectionalLight('#fff4e4', 2.4)
  const maker = new THREE.PMREMGenerator(renderer), room = new RoomEnvironment(), sky = maker.fromScene(room, 0.04)
  room.dispose()
  maker.dispose()
  scene.environment = sky.texture
  scene.environmentIntensity = 0.6
  scene.add(sun)
  let around = 0.6, clear = () => {}, model: LoadedModel | null = null, grid: THREE.GridHelper | null = null
  const draw = (floor = ground) => {
    if (!model) return
    const width = 'clientWidth' in canvas ? canvas.clientWidth || PICTURE : canvas.width, height = 'clientHeight' in canvas ? canvas.clientHeight || PICTURE : canvas.height
    if ('clientWidth' in canvas) renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    const [w, h, d] = model.size, reach = Math.hypot(w, h, d) / 2, away = (reach * 1.12) / Math.sin((camera.fov * Math.PI) / 360) / Math.min(1, camera.aspect)
    const from = new THREE.Vector3(Math.sin(around) * Math.cos(0.38), Math.sin(0.38), Math.cos(around) * Math.cos(0.38))
    camera.position.copy(from).multiplyScalar(away).add(new THREE.Vector3(0, h / 2, 0))
    camera.near = Math.max(0.001, away - reach * 4)
    camera.far = away + reach * 40
    camera.lookAt(0, h / 2, 0)
    camera.updateProjectionMatrix()
    sun.position.copy(from).applyAxisAngle(new THREE.Vector3(0, 1, 0), -0.7).setY(1.1)
    if (grid) grid.visible = floor
    renderer.render(scene, camera)
  }
  return {
    show(next) {
      clear()
      model = next
      const textures = texturesOf(next), group = new THREE.Group()
      for (const part of next.parts) {
        const own = next.materials[part.material]
        group.add(new THREE.Mesh(geometryOf(part, null), new THREE.MeshStandardMaterial({ ...textures.of(own), vertexColors: part.colour !== null })))
      }
      const across = Math.ceil(Math.max(next.size[0], next.size[2])) + 2
      grid = new THREE.GridHelper(across, across, '#8a8a8a', '#6a6a6a')
      scene.add(group, grid)
      clear = () => {
        for (const mesh of group.children as THREE.Mesh[]) { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose() }
        textures.dispose()
        grid?.dispose()
        scene.remove(group, grid!)
      }
      draw()
    },
    turn(by) { around += by; draw() },
    async picture() {
      draw(false)
      const blob = canvas instanceof HTMLCanvasElement ? await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png')) : await canvas.convertToBlob({ type: 'image/png' })
      draw()
      if (!blob) throw new Error('無法畫出縮圖')
      return blob
    },
    dispose() { clear(); sky.dispose(); renderer.dispose(); renderer.forceContextLoss() },
  }
}

/** A square picture of it, made out of sight. */
export async function pictureOf(model: LoadedModel): Promise<Blob> {
  const viewer = createViewer(new OffscreenCanvas(PICTURE, PICTURE), false)
  try {
    viewer.show(model)
    return await viewer.picture()
  } finally {
    viewer.dispose()
  }
}
