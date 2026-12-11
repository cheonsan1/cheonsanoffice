import type { zh } from './zh'

export const pl = {
  pdfDrawSettings: 'Ustawienia pióra',
  pdfDrawPen: 'Pióro',
  pdfDrawRect: 'Prostokąt',
  pdfDrawEllipse: 'Elipsa',
  pdfDrawLine: 'Linia',
  pdfDrawArrow: 'Strzałka',
  pdfDrawEraser: 'Gumka',
  pdfDrawShape: 'Kształt',
  pdfDrawBar: 'Narzędzia pióra',
  pdfDrawClose: 'Zamknij pióro',
  pdfDrawFirstHint: 'Jeden palec rysuje, dwa palce przesuwają widok',
  pdfDrawColor: 'Kolor',
  pdfDrawColorRed: 'Czerwony',
  pdfDrawColorYellow: 'Żółty',
  pdfDrawColorGreen: 'Zielony',
  pdfDrawColorBlue: 'Niebieski',
  pdfDrawColorBlack: 'Czarny',
  pdfDrawWidth: 'Grubość',
  pdfDrawWidthValue: '{width} pkt',
  pdfDrawFinger: 'Rysuj także palcem',
  pdfDrawFingerHint:
    'Gdy włączone, palec rysuje również po użyciu pióra. Gdy wyłączone, po użyciu pióra palec przesuwa stronę.',
  pdfDrawEraserHint:
    'Gumka usuwa tylko pociągnięcia i kształty, które nie zostały jeszcze zapisane.',
  pdfDrawRefused: 'Nie można teraz rysować. Spróbuj ponownie za chwilę.',
} as const satisfies Record<keyof typeof zh, string>
