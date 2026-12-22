# DisplayX

Aplikacja Windows do zapisywania i przełączania wejść monitorów. Interfejs działa w Electronie. Aplikacja komunikuje się z monitorami przez DDC/CI, korzystając z biblioteki Windows Dxva2 i kodu VCP `0x60`. Monitor musi obsługiwać przełączanie wejścia przez ten kod.

## Uruchomienie

Wymagany jest Windows i Node.js 22.12 lub nowszy do instalacji Electrona. Pierwsze uruchomienie pobiera pliki wykonywalne Electrona, jeśli jeszcze ich nie ma.

```powershell
npm.cmd ci
npm.cmd start
```

Włącz **DDC/CI** w menu ekranowym każdego monitora. Położenie opcji zależy od modelu.

## Profile

Kliknij **Identyfikuj monitory**, aby na kilka sekund wyświetlić na ekranach numery z listy aplikacji.

Przycisk **Zamknij (X)** chowa okno do zasobnika systemowego obok zegara. Przycisk **Minimalizuj** zwija okno na pasek zadań Windows. Kliknij ikonę DisplayX, aby przywrócić okno. Polecenie **Zakończ** w menu zasobnika zamyka aplikację.

Żeby zastosować profil bez otwierania okna, kliknij ikonę prawym przyciskiem myszy, wybierz **Przełącz profil** i kliknij nazwę zapisanego profilu.

Globalny skrót przechodzi do następnego profilu w kolejności z listy aplikacji i po ostatnim wraca do pierwszego. Domyślnie aplikacja próbuje **Ctrl+Shift+F9**. Bieżącą kombinację widać przy pozycji **Następny profil** w zasobniku. Żeby ją zmienić, wybierz **Skrót globalny** w tym samym menu.

Użyj **Eksportuj profile** w widoku **Profile**, by zapisać kopię wszystkich profili jako plik JSON. **Importuj profile** dodaje profile z takiego pliku, pomijając identyczne i zachowując istniejące. Jeżeli po przeniesieniu na inny komputer Windows nada monitorom inne identyfikatory, dopasuj monitory w edytorze profilu.

W menu zasobnika zaznacz **Uruchamiaj po zalogowaniu do Windows**. Aplikacja uruchomi się w zasobniku bez wyświetlania okna. Odznacz tę samą opcję, aby wyłączyć autostart. Przy uruchomieniu z projektu aplikacja wybierze gotowy EXE, jeśli istnieje. Jeśli przeniesiesz katalog aplikacji, włącz autostart ponownie z nowej lokalizacji.

1. Kliknij **Nowy profil**, wpisz nazwę i wybierz wejście dla każdego monitora, który ma uczestniczyć w przełączeniu. Opcja **Wstaw bieżące wejścia** przepisuje odczytane ustawienia do formularza.
2. Zapisz profil. Możesz utworzyć kolejny z innym zestawem wejść.
3. Kliknij **Zastosuj** przy wybranym profilu. Aplikacja wyświetli wynik osobno dla każdego monitora. Po odświeżeniu lista pokazuje wejścia, które wciąż da się odczytać z tego komputera.

Profile są zapisywane w `%APPDATA%\DisplayX\profiles.json`. Jeśli monitor nie zgłasza danego wejścia w DDC/CI, możesz wpisać jego kod ręcznie w edytorze. Kody i nazwy wejść mogą zależeć od modelu.

Monitor musi być widoczny dla Windows i osiągalny przez DDC/CI. Po przełączeniu na inny komputer połączenie DDC/CI może zniknąć. Żeby w takiej sytuacji wrócić, użyj menu ekranowego monitora lub uruchom aplikację na drugim komputerze i utwórz tam profil powrotny. Po zmianie portu lub stacji dokującej Windows może nadać monitorowi nowy identyfikator, wtedy przypisz wejście ponownie w profilu.

Tryb demonstracyjny używa dwóch symulowanych monitorów i osobnego pliku profili.

```powershell
npm.cmd run demo
```

## Praca nad kodem

`npm.cmd run dev` uruchamia aplikację i automatycznie restartuje jej okno po zapisaniu pliku interfejsu, procesu Electron lub obsługi DDC/CI. Zatrzymaj sesję skrótem **Ctrl+C**. Żeby pracować z symulowanymi monitorami, użyj `npm.cmd run dev -- --demo`.

## Wersja przenośna Windows

Po zainstalowaniu zależności wykonaj `npm.cmd run build:win`. W Eksploratorze otwórz plik `DisplayX.exe` w katalogu `dist/DisplayX`. Przy przenoszeniu aplikacji skopiuj cały katalog. Zamknij aplikację przed zbudowaniem nowej wersji w tym samym katalogu. Do uruchomienia gotowej aplikacji nie potrzeba Node.js.

## Instalator Windows

Zainstaluj [Inno Setup 7](https://jrsoftware.org/inno-setup/downloads) i użyj Node.js x64. Po zainstalowaniu zależności projektu wykonaj `npm.cmd run build:installer`. Gotowy plik znajdziesz w `dist/DisplayX-Setup.exe`. Jeżeli kompilator jest w niestandardowym katalogu, ustaw `INNO_SETUP_COMPILER` na pełną ścieżkę do `ISCC.exe`.

Instalator kopiuje DisplayX na konto bieżącego użytkownika i dodaje skrót w menu Start. Program można odinstalować w ustawieniach Windows. Profile i ustawienia pozostają w `%APPDATA%\DisplayX` po instalacji, aktualizacji i odinstalowaniu. Jeśli autostart wskazywał plik `DisplayX.exe` z wersji przenośnej, instalator przekieruje ten wpis na zainstalowaną kopię.
