import type { zh } from './zh'

export const nl = {
  homeSetGeneralTitle: 'Algemeen',
  homeSetEditorsTitle: 'Editors',
  homeSetEditorsHint:
    'Uitgeschakelde editors verdwijnen uit de lijst met nieuwe documenten. Staan ze allemaal uit, dan gelden ze allemaal als aan.',
  homeSetEditorHwp: 'HWP',
  homeSetEditorMarkdown: 'Markdown',
  homeSetEditorPdfTools: 'PDF-hulpmiddelen',
  homeSetCardsTitle: 'Nieuwe documenten op het startscherm',
  homeSetCardShow: '{name} tonen op het startscherm',
  homeSetCardUp: '{name} omhoog',
  homeSetCardDown: '{name} omlaag',
  homeSetKeepScreenOn: 'Scherm aan houden tijdens het lezen',
  homeSetKeepScreenOnDesc:
    'Het scherm blijft aan terwijl je een pdf of epub leest of een PPT presenteert.',
  homeSetFoldersTitle: 'Documentmappen',
  homeSetFoldersEmpty:
    'Nog geen mappen gekoppeld. Koppel een map om de bestanden meteen op het tabblad Mappen te zien.',
  homeSetFolderLink: 'Map koppelen',
  homeSetFolderRelink: 'Opnieuw koppelen',
  homeSetFolderRemove: 'Verwijderen',
  homeSetFolderRemoveNamed: '{name} verwijderen',
  homeSetFolderOk: 'Gekoppeld',
  homeSetFolderLost:
    'Deze map is niet bereikbaar. Heb je hem verplaatst of verwijderd, koppel hem dan opnieuw.',
  homeSetFolderRemoveTitle: 'Map ‘{name}’ verwijderen?',
  homeSetFolderRemoveBody:
    'De {count} items bij recent en favorieten voor bestanden in deze map worden ook verwijderd. De bestanden zelf blijven staan.',
  homeSetBackupsTotal: 'Totaal {size}',
  homeSetStorageTitle: 'Opslag',
  homeSetStorageRecovery: 'Herstelkopieën',
  homeSetStorageTemp: 'Tijdelijke bestanden',
  homeSetStorageBackups: 'Originele HWP-back-ups',
  homeSetStorageClearTemp: 'Tijdelijke bestanden wissen',
  homeSetStorageClearRecovery: 'Alle herstelkopieën wissen',
  homeSetStorageClearTempTitle: 'Tijdelijke bestanden wissen?',
  homeSetStorageClearTempBody:
    'Hiermee worden bestanden gewist die even zijn gemaakt bij delen of ontvangen. Je documenten blijven zoals ze zijn.',
  homeSetStorageClearRecoveryTitle: 'Alle herstelkopieën wissen?',
  homeSetStorageClearRecoveryBody:
    'Niet-opgeslagen wijzigingen gaan verloren. De herstelkopie van het document dat nu open is, blijft bewaard.',
  homeSetStorageClearAction: 'Wissen',
  homeSetStorageCleared: '{size} vrijgemaakt.',
  homeSetFailed: 'Dat is niet gelukt. Probeer het zo opnieuw.',
  homeSetUpdateNotice: 'Melding nieuwe versie',
  homeSetUpdateNoticeDesc: 'Op het startscherm melden wanneer de store een nieuwe versie heeft.',
  homeUpdateAvailable: 'Er is een nieuwe versie beschikbaar.',
  homeUpdateAvailableVersion: 'Versie {version} is beschikbaar.',
  homeUpdateAction: 'Bijwerken',
  homeUpdateCheck: 'Zoeken naar nieuwe versie',
  homeUpdateLatest: 'Je hebt de nieuwste versie.',
  homeUpdateUnknown: 'Kan nu niet zoeken naar een nieuwe versie.',
  homeUpdateStartFailed: 'Kan de store niet openen.',
  homeRecentReceived: 'Ontvangen bestand',
  homeSetStorageReceived: 'Kopieën van ontvangen bestanden',
  homeSetStorageClearReceived: 'Kopieën van ontvangen bestanden wissen',
  homeSetStorageClearReceivedTitle: 'Kopieën van ontvangen bestanden wissen?',
  homeSetStorageClearReceivedBody:
    'Ze verdwijnen uit de lijst met recente bestanden. De originelen blijven in de app die ze stuurde. Het geopende document blijft bewaard.',
} as const satisfies Record<keyof typeof zh, string>
