// The same table (a top 1.2 × 0.8 m on four legs, 0.7 m high) as each kind of file a person may bring, in the
// units and axes that kind usually has; and a picture. Each entry is the files to pick together.

/** Boxes as [x, y, z] of the lowest corner and [w, h, d], in metres. */
const BOXES = [[[-0.6, 0.66, -0.4], [1.2, 0.04, 0.8]], ...[[-0.58, -0.38], [0.52, -0.38], [-0.58, 0.32], [0.52, 0.32]].map(([x, z]) => [[x, 0, z], [0.06, 0.66, 0.06]])]
const FACES = [[1, 3, 7, 5], [0, 4, 6, 2], [2, 6, 7, 3], [0, 1, 5, 4], [4, 5, 7, 6], [0, 2, 3, 1]]
const CORNERS = BOXES.flatMap(([at, size]) => Array.from({ length: 8 }, (_, i) => [0, 1, 2].map((k) => at[k] + (i >> k & 1) * size[k])))
const QUADS = BOXES.flatMap((_, n) => FACES.map((face) => face.map((v) => v + n * 8)))
const UV = [[0, 0], [1, 0], [1, 1], [0, 1]]

export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAE0lEQVR4nGM40RMwLd6IAYiBLAAo4AWXmXXDEQAAAABJRU5ErkJggg==', 'base64')
const file = (name, content, mimeType = 'application/octet-stream') => ({ name, mimeType, buffer: Buffer.from(content) })

function gltf(uris) {
  const position = [], uv = []
  for (const quad of QUADS) for (const k of [0, 1, 2, 0, 2, 3]) { position.push(...CORNERS[quad[k]]); uv.push(...UV[k]) }
  const count = position.length / 3, bin = Buffer.concat([Buffer.from(new Float32Array(position).buffer), Buffer.from(new Float32Array(uv).buffer), ...(uris ? [] : [PNG])])
  const json = {
    asset: { version: '2.0' }, scenes: [{ nodes: [0] }], scene: 0, nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 }, roughnessFactor: 0.6, metallicFactor: 0 } }], textures: [{ source: 0 }],
    accessors: [{ bufferView: 0, componentType: 5126, count, type: 'VEC3', min: [-0.6, 0, -0.4], max: [0.6, 0.7, 0.4] }, { bufferView: 1, componentType: 5126, count, type: 'VEC2' }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: count * 12 }, { buffer: 0, byteOffset: count * 12, byteLength: count * 8 }, ...(uris ? [] : [{ buffer: 0, byteOffset: count * 20, byteLength: PNG.length }])],
    images: [uris ? { uri: 'textures/Table%20Top.png' } : { bufferView: 2, mimeType: 'image/png' }], buffers: [{ byteLength: bin.length, ...(uris ? { uri: 'table.bin' } : {}) }],
  }
  return { json, bin }
}
function glb() {
  const { json, bin } = gltf(false), pad = (b, by) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, by)])
  const text = pad(Buffer.from(JSON.stringify(json)), 32), rest = pad(bin, 0), words = (...n) => Buffer.from(new Uint32Array(n).buffer)
  return Buffer.concat([words(0x46546c67, 2, 28 + text.length + rest.length, text.length, 0x4e4f534a), text, words(rest.length, 0x004e4942), rest])
}
const separate = gltf(true)
const obj = (mtl) => `${mtl ? 'mtllib table.mtl\n' : ''}${CORNERS.map((c) => `v ${c.join(' ')}`).join('\n')}\n${UV.map((c) => `vt ${c.join(' ')}`).join('\n')}\nusemtl top\n${QUADS.map((q) => `f ${q.map((v, k) => `${v + 1}/${k + 1}`).join(' ')}`).join('\n')}\n`
// Printed in millimetres with z up.
const stl = `solid table\n${QUADS.flatMap((q) => [[0, 1, 2], [0, 2, 3]].map((t) => `facet normal 0 0 0\nouter loop\n${t.map((k) => { const [x, y, z] = CORNERS[q[k]]; return `vertex ${x * 1000} ${-z * 1000} ${y * 1000}` }).join('\n')}\nendloop\nendfacet`)).join('\n')}\nendsolid table\n`
const list = (values) => `*${values.length} {\n\t\t\ta: ${values.join(',')}\n\t\t}`
// In centimetres.
const fbx = `; FBX 7.4.0 project file
FBXHeaderExtension:  {
	FBXHeaderVersion: 1003
	FBXVersion: 7400
}
GlobalSettings:  {
	Version: 1000
	Properties70:  {
		P: "UpAxis", "int", "Integer", "",1
		P: "UnitScaleFactor", "double", "Number", "",1
	}
}
Objects:  {
	Geometry: 1001, "Geometry::table", "Mesh" {
		Vertices: ${list(CORNERS.flat().map((v) => +(v * 100).toFixed(4)))}
		PolygonVertexIndex: ${list(QUADS.flatMap(([a, b, c, d]) => [a, b, c, -d - 1]))}
		GeometryVersion: 124
	}
	Model: 1002, "Model::table", "Mesh" {
		Version: 232
		Properties70:  {
			P: "Lcl Scaling", "Lcl Scaling", "", "A",1,1,1
		}
	}
	Material: 1003, "Material::wood", "" {
		Version: 102
		ShadingModel: "phong"
		Properties70:  {
			P: "DiffuseColor", "Color", "", "A",0.6,0.4,0.2
		}
	}
}
Connections:  {
	C: "OO",1002,0
	C: "OO",1001,1002
	C: "OO",1003,1002
}
`
export const MODEL_FILES = {
  glb: [file('table.glb', glb())],
  gltf: [file('table.gltf', JSON.stringify(separate.json)), file('table.bin', separate.bin), file('Table Top.png', PNG, 'image/png')],
  fbx: [file('table.fbx', fbx)],
  obj: [file('table.obj', obj(true)), file('table.mtl', 'newmtl top\nKd 1 1 1\nmap_Kd C:\\Users\\me\\maps\\wood.png\n'), file('wood.png', PNG, 'image/png')],
  stl: [file('table.stl', stl)],
}
export const TABLE = [1.2, 0.7, 0.8]
