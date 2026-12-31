/*
 * Written by scripts/make-habitat-meshes.mjs: the shapes a part can take from renderer/public/habitat/meshes.bin.
 * People's own copies of a built-in theme name these too, so a name that has shipped stays.
 */
export interface MeshInfo {
  /** Metres, and where the middle of that box is from the point the shape was made about (mostly its foot). */
  size: [number, number, number]
  middle: [number, number, number]
  /** Changes with the shape: light baked round it no longer fits. */
  hash: string
}

export const MESH_FILE = '48a805a95928'

export const MESHES: Record<string, MeshInfo> = {
  'apple': { size: [0.1477, 0.1407, 0.1492], middle: [0.0004, 0.0717, 0], hash: 'acce45dd' },
  'armchair-frame': { size: [0.778, 0.9588, 0.8423], middle: [0, 0.4744, -0.0629], hash: 'd7eef352' },
  'armchair-leather': { size: [0.6572, 0.8079, 0.8305], middle: [0, 0.6472, -0.0391], hash: 'fff81b91' },
  'basin': { size: [0.858, 0.5977, 0.7643], middle: [-0.0037, 0.1774, 0.0083], hash: '1b3904b8' },
  'bed-pillow': { size: [0.64, 0.1429, 0.4], middle: [0, 0.012, 0], hash: '726f3de1' },
  'boulder': { size: [0.7044, 0.353, 0.4988], middle: [-0.0157, -0.01, 0.0098], hash: '33f5e7a8' },
  'boulder-flat': { size: [0.6466, 0.1195, 0.4499], middle: [-0.0023, 0.0059, 0.0299], hash: '5113696a' },
  'boulder-tall': { size: [0.5105, 0.8901, 0.45], middle: [0.0234, -0.0219, 0.0067], hash: '6a8fbefb' },
  'cabbage': { size: [0.614, 0.2346, 0.6029], middle: [-0.0014, 0.1105, -0.0058], hash: '4d63e416' },
  'cart-wheel': { size: [0.1737, 0.86, 0.86], middle: [0, 0, 0], hash: 'f74d5e61' },
  'cart-wheel-iron': { size: [0.277, 0.9, 0.9028], middle: [-0.0615, 0, 0], hash: 'e56bc145' },
  'chair-cloth': { size: [0.5221, 0.7551, 0.5453], middle: [-0.0002, 0.7025, -0.0269], hash: 'd787c72c' },
  'chair-plastic': { size: [0.6657, 0.8002, 0.6302], middle: [0, 0.4011, -0.0189], hash: '5a140086' },
  'chair-steel': { size: [0.5576, 0.3041, 0.5309], middle: [0, 0.2159, 0.0245], hash: '0e22a201' },
  'clock-marks': { size: [0.46, 0.46, 0.016], middle: [0, 0, 0.034], hash: '976a5ea2' },
  'clock-rim': { size: [0.5635, 0.5635, 0.0517], middle: [0, 0, 0.0253], hash: '5d5a2d44' },
  'futon-fold': { size: [1.012, 0.2508, 0.7611], middle: [-0.0002, 0.104, 0.0327], hash: '52c59d66' },
  'hay-bale': { size: [1.072, 0.5212, 0.5815], middle: [0.0009, -0.0009, 0.0027], hash: 'b239b93e' },
  'hay-bale-straw': { size: [1.2208, 0.6754, 0.7212], middle: [-0.0112, -0.0034, -0.0048], hash: '7cfe302e' },
  'hay-bale-twine': { size: [0.5309, 0.5114, 0.5714], middle: [-0.0006, 0, 0], hash: '08387368' },
  'hay-pile': { size: [1.7909, 0.6089, 1.3207], middle: [-0.0169, 0.3045, 0.0257], hash: '38d24d4e' },
  'hay-pile-straw': { size: [2.0992, 0.8682, 1.5921], middle: [-0.0265, 0.2825, 0.0354], hash: '475698a9' },
  'kettle': { size: [0.38, 0.3543, 0.3183], middle: [0.0308, 0.1758, 0], hash: '19115a8f' },
  'lamp-arm': { size: [0.1794, 0.5493, 0.2287], middle: [0, 0.2744, -0.0247], hash: '62165869' },
  'lamp-shade': { size: [0.1701, 0.1295, 0.1701], middle: [0, 0.0638, 0], hash: '150c574a' },
  'mikan': { size: [0.0994, 0.0843, 0.0995], middle: [0.0002, 0.0424, -0.0002], hash: '85302281' },
  'milk-can': { size: [0.3618, 0.7021, 0.3618], middle: [0, 0.3502, 0], hash: '2ddc7b06' },
  'milk-can-handles': { size: [0.4745, 0.1588, 0.019], middle: [0, 0.53, 0], hash: '215ba630' },
  'monitor-shell': { size: [0.62, 0.373, 0.0438], middle: [0, -0.0015, 0.0139], hash: '37344d34' },
  'monitor-stand': { size: [0.25, 0.295, 0.18], middle: [0, -0.1525, 0.02], hash: '2ba438fa' },
  'mug': { size: [0.1194, 0.0961, 0.0856], middle: [0.0169, 0.0475, 0], hash: '7c19b07d' },
  'nest': { size: [1.5607, 0.2996, 1.428], middle: [0.0157, 0.1138, 0.0044], hash: '7fd70611' },
  'nest-straw': { size: [1.7695, 0.5315, 1.6345], middle: [0.0132, 0.1591, -0.0057], hash: '8a486a6e' },
  'pendant-shade': { size: [0.6016, 0.3128, 0.6016], middle: [0, 0.1552, 0], hash: '0dfb94f0' },
  'plant-pot': { size: [0.4262, 0.402, 0.4263], middle: [0, 0.2001, -0.0004], hash: '104128aa' },
  'pouf': { size: [0.6712, 0.4001, 0.6653], middle: [0.0001, 0.2, -0.0009], hash: '1a45842f' },
  'pouf-button': { size: [0.055, 0.026, 0.055], middle: [0, 0.366, 0], hash: '4ead3d19' },
  'pumpkin': { size: [0.9863, 0.6384, 0.9868], middle: [0.0008, -0.006, -0.0033], hash: '855f5860' },
  'pumpkin-stem': { size: [0.2892, 0.2062, 0.2171], middle: [0.0305, 0.3531, 0.0115], hash: '068bb16f' },
  'round-bale': { size: [1.1669, 1.3067, 1.3153], middle: [-0.0006, -0.0003, 0.0001], hash: 'bcfdc0f6' },
  'round-bale-straw': { size: [1.3218, 1.3999, 1.3991], middle: [0.0079, 0.0044, -0.007], hash: 'a06ff252' },
  'scarecrow-belt': { size: [0.4698, 0.6007, 0.3829], middle: [0, 0.3692, 0.0185], hash: '92a744cf' },
  'scarecrow-hat': { size: [0.6493, 0.3154, 0.6582], middle: [0.0088, 0.9619, 0.0002], hash: 'afdb8518' },
  'scarecrow-head': { size: [0.317, 0.3426, 0.3197], middle: [-0.0019, 0.8196, 0.0002], hash: '33a71d9a' },
  'scarecrow-shirt': { size: [1.2839, 0.6537, 0.3844], middle: [0.0014, 0.3014, 0.0046], hash: 'e4f30d59' },
  'scarecrow-straw': { size: [1.5841, 0.8316, 0.3657], middle: [-0.0007, 0.2529, 0.0053], hash: '629b7d1d' },
  'sofa-arms': { size: [2.1415, 0.512, 0.86], middle: [0.0002, 0.366, 0], hash: '2013832d' },
  'sofa-cushions': { size: [1.7667, 0.6539, 0.8332], middle: [0, 0.578, 0.0393], hash: 'c6e18b6e' },
  'sofa-feet': { size: [1.8292, 0.1275, 0.6898], middle: [0, 0.0582, 0], hash: '63d6662c' },
  'sofa-frame': { size: [1.8, 0.6712, 0.8688], middle: [0, 0.4456, -0.0244], hash: '31851bf9' },
  'stone-lantern': { size: [0.8206, 1.4406, 0.9213], middle: [0.0006, 0.7176, -0.0011], hash: 'd3b303ec' },
  'tea-bowl': { size: [0.1257, 0.0902, 0.1277], middle: [0, 0.0436, 0.0002], hash: '0bc9358d' },
  'teapot': { size: [0.2383, 0.1616, 0.18], middle: [0.0291, 0.0802, 0], hash: '4f2a80a1' },
  'throw-pillow': { size: [0.4702, 0.1667, 0.4702], middle: [0, 0, 0], hash: '116c3962' },
  'vase': { size: [0.2624, 0.3026, 0.2624], middle: [0, 0.1507, 0], hash: '73bd2896' },
  'well-stones': { size: [1.5982, 0.7873, 1.6142], middle: [-0.0032, 0.3928, 0.0007], hash: '629f6958' },
  'wood-chair': { size: [0.4599, 0.8425, 0.4873], middle: [0, 0.4193, -0.0293], hash: 'abb4c7a7' },
  'zabuton': { size: [0.66, 0.1054, 0.66], middle: [0, 0.008, 0], hash: '8e44d1de' },
  'zabuton-thread': { size: [0.754, 0.0842, 0.754], middle: [0, 0.0038, 0], hash: '52628bd2' },
}
