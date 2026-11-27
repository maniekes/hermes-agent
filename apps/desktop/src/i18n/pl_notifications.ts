import { registerAppLocale } from './registry'

registerAppLocale('pl', {
  endonym: 'Polski',
  translations: {
    settings: {
      notifications: {
        webPushPolicy: {
          title: 'Powiadomienia o odpowiedzi',
          inherit: 'Domyślne (wył.)',
          inheritOn: 'Domyślne (wł.)',
          on: 'Włączone',
          off: 'Wyłączone',
          unconfirmed: 'Nie udało się potwierdzić ustawienia rozmowy po zapisie.',
          failed: 'Nie udało się zapisać ustawienia tej rozmowy. Spróbuj ponownie.'
        },
        webPushProfileDefault: {
          label: 'Domyślne powiadomienia o odpowiedzi ({profile})',
          description: 'Na wszystkich urządzeniach, dla nowych i istniejących rozmów z ustawieniem „Domyślne” w tym profilu.',
          unconfirmed: 'Nie udało się potwierdzić domyślnego ustawienia po zapisie.',
          failed: 'Nie udało się zapisać domyślnego ustawienia. Spróbuj ponownie.',
          unavailable: 'Nie udało się odczytać domyślnego ustawienia.'
        },
        webPushPreview: {
          label: 'Pokazuj podgląd treści',
          description: 'Pokazuje tytuł rozmowy i fragment odpowiedzi w powiadomieniach tego urządzenia. Po wyłączeniu zobaczysz ogólny komunikat.'
        },
        webPush: {
          disable: 'Wyłącz dla tego profilu',
          disableAll: 'Wyłącz dla wszystkich profili na tym urządzeniu',
          noWorker: 'Ta przeglądarka nie udostępnia service workerów lub Push API.',
          workerFailed: 'Nie udało się uruchomić komponentu powiadomień w tle.',
          unavailableFeature: 'Powiadomienia w tle są niedostępne dla tego profilu.',
          permissionFailed: 'Przeglądarka nie mogła poprosić o zgodę na powiadomienia.',
          title: 'Odpowiedź gotowa, gdy Hermes jest zamknięty',
          enable: 'Skonfiguruj',
          repair: 'Napraw',
          needsRepair: 'Odnów połączenie powiadomień w tle na tym urządzeniu.',
          retry: 'Sprawdź ponownie',
          setup: 'Skonfiguruj powiadomienia o odpowiedzi w tle dla tego profilu.',
          active: 'Powiadomienia w tle są aktywne dla tego profilu na tym urządzeniu.',
          unavailable: 'Nie udało się sprawdzić stanu powiadomień w tle.',
          setupUnconfirmed: 'Nie udało się potwierdzić konfiguracji powiadomień w tle. Najpierw sprawdź ich stan.',
          previewUnconfirmed: 'Nie udało się potwierdzić ustawienia podglądu treści.',
          failed: 'Nie udało się zapisać ustawień powiadomień w tle. Spróbuj ponownie.',
          checking: 'Sprawdzanie stanu powiadomień w tle…',
        }
      }
    }
  }
}, 'app:notifications')
