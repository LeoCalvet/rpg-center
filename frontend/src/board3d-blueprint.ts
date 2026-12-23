export type Board3DLibraryModel = {
  id: string
  name: string
  folderId: string
  file?: boolean
  size?: { x: number; y: number; z: number }
  pixelArt?: boolean
  description?: string
  source?: string
  version?: number
}

export function formatBoard3DAIGuide(models: Board3DLibraryModel[]) {
  const builtinNotes: Record<string, string> = {
    parede: 'parede central (1x1x0.5 ao longo de X; rotation [0,2,0] alinha em Z)',
    'parede-lateral': 'parede rente a +Z ([0,4,0] em -Z, [0,2,0] em +X, [0,6,0] em -X)',
    escada: 'sobe de -Z para +Z sem rotação ([0,4,0] sobe para -Z, [0,2,0] para +X, [0,6,0] para -X; z=4 vira escada de ponta cabeça; z=2 deita de lado como quina vertical em L)',
    laje: 'meio bloco na metade inferior da célula (1x0.5x1; rotation [0,0,4] coloca na metade superior)',
    vazado: 'bloco com furo circular em Y ([2,0,0] furo em Z, [0,0,2] furo em X)',
  }
  const modelLines = [
    '- (omitir modelId): cubo sólido 1x1x1 (não aceita rotação)',
    ...models.map(model => {
      const note = builtinNotes[model.id]
      if (note) return `- "${model.id}": ${model.name} (${note})`
      const size = model.size ? `${model.size.x}x${model.size.y}x${model.size.z} blocos` : '1x1x1 bloco'
      const extra = model.description ? ` - ${model.description}` : ''
      return `- "${model.id}": ${model.name} (${size}${extra})`
    }),
  ]

  return [
    'Gere apenas um JSON válido para a Mesa 3D do RPG Center.',
    'Eixos: X = largura, Y = altura (chão em Y=0), Z = profundidade. Cada unidade é 1 bloco.',
    'A origem [0, 0, 0] sempre fica preservada como cubo sólido automaticamente.',
    'Rotação opcional: [x, y, z] com inteiros de 0 a 7 (passos de 45°: 2=90°, 4=180°, 6=270°). Só use rotation quando houver modelId.',
    'Cor opcional em cubos e formas básicas (paleta Cube World): "color": "#rrggbb" (ex.: grama "#58a846", folhagem "#3b8c42", terra "#8c5d3c", pedra "#8c96a6", pedra escura "#535d6e", madeira "#b07846", madeira escura "#63412a", areia "#dfc17b", água "#38a6d9", tijolo "#b55245", mármore "#eef2f6", bordô "#9e3445", ouro "#e0ac38").',
    'Operações disponíveis em "ops" (aplicadas em ordem, sobrescrevendo células anteriores):',
    '- {"op":"fill","from":[x1,y1,z1],"to":[x2,y2,z2],"modelId?":"...","rotation?":[x,y,z],"color?":"#rrggbb"}',
    '- {"op":"walls","from":[x1,y1,z1],"to":[x2,y2,z2],"modelId?":"...","rotation?":[x,y,z],"color?":"#rrggbb"} (só contorno externo em X/Z)',
    '- {"op":"clear","from":[x1,y1,z1],"to":[x2,y2,z2]} (abre portas, janelas e vãos)',
    '- {"op":"set","at":[x,y,z],"modelId?":"...","rotation?":[x,y,z],"color?":"#rrggbb"}',
    'Limites: até 5000 operações e 100000 blocos no total (permite mapas 100x100+).',
    'Modelos disponíveis nesta mesa:',
    ...modelLines,
    'Exemplo mínimo:',
    '{"ops":[{"op":"fill","from":[-4,0,-4],"to":[4,0,4]},{"op":"walls","from":[-4,1,-4],"to":[4,3,4]},{"op":"clear","from":[0,1,4],"to":[0,2,4]},{"op":"set","at":[0,1,-2],"modelId":"escada","rotation":[0,4,0]}]}',
  ].join('\n')
}
