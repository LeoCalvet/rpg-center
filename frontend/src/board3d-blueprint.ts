export type Board3DLibraryModel = {
  id: string
  name: string
  folderId: string
  file?: boolean
  size?: { x: number; y: number; z: number }
  pixelArt?: boolean
  description?: string
  source?: string
}

export function formatBoard3DAIGuide(models: Board3DLibraryModel[]) {
  const builtinNotes: Record<string, string> = {
    parede: 'parede central (1x1x0.5 ao longo de X; rotation [0,2,0] alinha em Z)',
    'parede-lateral': 'parede rente a +Z ([0,4,0] em -Z, [0,2,0] em +X, [0,6,0] em -X)',
    escada: 'sobe de -Z para +Z sem rotação ([0,4,0] sobe para -Z, [0,2,0] para +X, [0,6,0] para -X)',
    laje: 'meio bloco na metade inferior da célula (1x0.5x1)',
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
    'Cor opcional em cubos e formas básicas: "color": "#rrggbb" (ex.: pedra "#8f96a3", ardósia "#4b5563", arenito "#a89b86", tijolo "#9c4f3d", carvalho "#8b5e3c", madeira escura "#563925", grama "#588247", tapete "#8a2f3a", água "#3b7ba8").',
    'Operações disponíveis em "ops" (aplicadas em ordem, sobrescrevendo células anteriores):',
    '- {"op":"fill","from":[x1,y1,z1],"to":[x2,y2,z2],"modelId?":"...","rotation?":[x,y,z],"color?":"#rrggbb"}',
    '- {"op":"walls","from":[x1,y1,z1],"to":[x2,y2,z2],"modelId?":"...","rotation?":[x,y,z],"color?":"#rrggbb"} (só contorno externo em X/Z)',
    '- {"op":"clear","from":[x1,y1,z1],"to":[x2,y2,z2]} (abre portas, janelas e vãos)',
    '- {"op":"set","at":[x,y,z],"modelId?":"...","rotation?":[x,y,z],"color?":"#rrggbb"}',
    'Limites: até 2000 operações e 20000 blocos no total.',
    'Modelos disponíveis nesta mesa:',
    ...modelLines,
    'Exemplo mínimo:',
    '{"ops":[{"op":"fill","from":[-4,0,-4],"to":[4,0,4]},{"op":"walls","from":[-4,1,-4],"to":[4,3,4]},{"op":"clear","from":[0,1,4],"to":[0,2,4]},{"op":"set","at":[0,1,-2],"modelId":"escada","rotation":[0,4,0]}]}',
  ].join('\n')
}
