export type Board3DLibraryModel = { id: string; name: string; folderId: string; file?: boolean }

export const sampleBoard3DBlueprint = {
  ops: [
    // Piso do salão principal e entrada frontal
    { op: 'fill', from: [-7, 0, -6], to: [7, 0, 6] },
    { op: 'fill', from: [-2, 0, 7], to: [2, 0, 7] },
    { op: 'fill', from: [-2, 0, 8], to: [2, 0, 8], modelId: 'laje' },

    // Paredes externas (altura 5) e abertura do portão frontal (+Z)
    { op: 'walls', from: [-7, 1, -6], to: [7, 5, 6] },
    { op: 'clear', from: [-1, 1, 6], to: [1, 3, 6] },

    // Ameias no topo e um trecho parcialmente desabado no canto sudeste
    { op: 'clear', from: [-5, 5, 6], to: [-3, 5, 6] },
    { op: 'clear', from: [3, 5, 6], to: [5, 5, 6] },
    { op: 'clear', from: [4, 4, 4], to: [7, 5, 6] },
    { op: 'clear', from: [-7, 5, -3], to: [-7, 5, -1] },
    { op: 'clear', from: [-7, 5, 1], to: [-7, 5, 3] },

    // Janelas circulares nas paredes (vazado rotacionado para eixo horizontal)
    { op: 'set', at: [-4, 3, 6], modelId: 'vazado', rotation: [2, 0, 0] },
    { op: 'set', at: [-4, 4, -6], modelId: 'vazado', rotation: [2, 0, 0] },
    { op: 'set', at: [0, 4, -6], modelId: 'vazado', rotation: [2, 0, 0] },
    { op: 'set', at: [4, 4, -6], modelId: 'vazado', rotation: [2, 0, 0] },
    { op: 'set', at: [-7, 3, -3], modelId: 'vazado', rotation: [0, 0, 2] },
    { op: 'set', at: [-7, 3, 2], modelId: 'vazado', rotation: [0, 0, 2] },
    { op: 'set', at: [7, 3, -3], modelId: 'vazado', rotation: [0, 0, 2] },

    // Mezanino elevado ao fundo (y = 3) sustentado por pilares
    { op: 'fill', from: [-6, 3, -5], to: [6, 3, -2] },
    { op: 'fill', from: [-3, 1, -2], to: [-3, 2, -2] },
    { op: 'fill', from: [3, 1, -2], to: [3, 2, -2] },

    // Guarda-corpo do mezanino (rente à borda frontal +Z)
    { op: 'fill', from: [-3, 4, -2], to: [3, 4, -2], modelId: 'parede-lateral', rotation: [0, 0, 0] },

    // Escadaria dupla simétrica subindo do salão (+Z) até o mezanino (-Z)
    { op: 'fill', from: [-5, 1, 1], to: [-4, 1, 1], modelId: 'escada', rotation: [0, 4, 0] },
    { op: 'fill', from: [-5, 1, 0], to: [-4, 1, 0] },
    { op: 'fill', from: [-5, 2, 0], to: [-4, 2, 0], modelId: 'escada', rotation: [0, 4, 0] },
    { op: 'fill', from: [-5, 1, -1], to: [-4, 2, -1] },
    { op: 'fill', from: [-5, 3, -1], to: [-4, 3, -1], modelId: 'escada', rotation: [0, 4, 0] },

    { op: 'fill', from: [4, 1, 1], to: [5, 1, 1], modelId: 'escada', rotation: [0, 4, 0] },
    { op: 'fill', from: [4, 1, 0], to: [5, 1, 0] },
    { op: 'fill', from: [4, 2, 0], to: [5, 2, 0], modelId: 'escada', rotation: [0, 4, 0] },
    { op: 'fill', from: [4, 1, -1], to: [5, 2, -1] },
    { op: 'fill', from: [4, 3, -1], to: [5, 3, -1], modelId: 'escada', rotation: [0, 4, 0] },

    // Pilares internos, mesa/altar no mezanino e poço sob o mezanino
    { op: 'fill', from: [-4, 1, 3], to: [-4, 4, 3] },
    { op: 'fill', from: [4, 1, 3], to: [4, 3, 3] },
    { op: 'fill', from: [-1, 4, -5], to: [1, 4, -5], modelId: 'laje' },
    { op: 'set', at: [0, 0, -4], modelId: 'vazado' },
  ],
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
      return note ? `- "${model.id}": ${model.name} (${note})` : `- "${model.id}": ${model.name} (modelo GLB da mesa)`
    }),
  ]

  return [
    'Gere apenas um JSON válido para a Mesa 3D do RPG Center.',
    'Eixos: X = largura, Y = altura (chão em Y=0), Z = profundidade. Cada unidade é 1 bloco.',
    'A origem [0, 0, 0] sempre fica preservada como cubo sólido automaticamente.',
    'Rotação opcional: [x, y, z] com inteiros de 0 a 7 (passos de 45°: 2=90°, 4=180°, 6=270°). Só use rotation quando houver modelId.',
    'Operações disponíveis em "ops" (aplicadas em ordem, sobrescrevendo células anteriores):',
    '- {"op":"fill","from":[x1,y1,z1],"to":[x2,y2,z2],"modelId?":"...","rotation?":[x,y,z]}',
    '- {"op":"walls","from":[x1,y1,z1],"to":[x2,y2,z2],"modelId?":"...","rotation?":[x,y,z]} (só contorno externo em X/Z)',
    '- {"op":"clear","from":[x1,y1,z1],"to":[x2,y2,z2]} (abre portas, janelas e vãos)',
    '- {"op":"set","at":[x,y,z],"modelId?":"...","rotation?":[x,y,z]}',
    'Limites: até 2000 operações e 20000 blocos no total.',
    'Modelos disponíveis nesta mesa:',
    ...modelLines,
    'Exemplo mínimo:',
    '{"ops":[{"op":"fill","from":[-4,0,-4],"to":[4,0,4]},{"op":"walls","from":[-4,1,-4],"to":[4,3,4]},{"op":"clear","from":[0,1,4],"to":[0,2,4]},{"op":"set","at":[0,1,-2],"modelId":"escada","rotation":[0,4,0]}]}',
  ].join('\n')
}
