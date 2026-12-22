#define AppName "DisplayX"
#define AppExeName AppName + ".exe"

[Setup]
AppId={{BCC14F73-426A-477C-A203-89D5F51D7B3A}
AppName={#AppName}
AppVersion={#AppVersion}
AppUpdatesURL=https://github.com/piotrpyczek/DisplayX/releases
DefaultDirName={localappdata}\Programs\{#AppName}
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DisableProgramGroupPage=yes
UninstallDisplayIcon={app}\{#AppExeName}
SetupIconFile={#AppSource}\resources\app\assets\monitor.ico
OutputBaseFilename=DisplayX-Setup
WizardStyle=modern
Compression=lzma2
SolidCompression=yes
CloseApplications=yes
RestartApplications=no

[Languages]
Name: "polish"; MessagesFile: "compiler:Languages\Polish.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "{#AppSource}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\{#AppExeName}"; WorkingDir: "{app}"

[Run]
Filename: "{app}\{#AppExeName}"; WorkingDir: "{app}"; Description: "{cm:LaunchProgram,{#AppName}}"; Flags: nowait postinstall skipifsilent

[Code]
const
  StartupKey = 'Software\Microsoft\Windows\CurrentVersion\Run';
  StartupArgument = ' --start-hidden';

function InstalledExecutable(): String;
begin
  Result := ExpandConstant('{app}\{#AppExeName}');
end;

function StartupExecutable(): String;
var
  Command: String;
  ArgumentStart: Integer;
begin
  Result := '';
  if not RegQueryStringValue(HKCU, StartupKey, '{#AppName}', Command) then
    Exit;

  ArgumentStart := Length(Command) - Length(StartupArgument) + 1;
  if (ArgumentStart <= 1) or (CompareText(Copy(Command, ArgumentStart, Length(StartupArgument)), StartupArgument) <> 0) then
    Exit;

  Result := RemoveQuotes(Copy(Command, 1, ArgumentStart - 1));
  if CompareText(ExtractFileName(Result), '{#AppExeName}') <> 0 then
    Result := '';
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if (CurStep = ssPostInstall) and (StartupExecutable() <> '') then
    if not RegWriteStringValue(HKCU, StartupKey, '{#AppName}', AddQuotes(InstalledExecutable()) + StartupArgument) then
      Log('Could not update the existing DisplayX startup entry.');
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if (CurUninstallStep = usPostUninstall) and (CompareText(StartupExecutable(), InstalledExecutable()) = 0) then
    if not RegDeleteValue(HKCU, StartupKey, '{#AppName}') then
      Log('Could not remove the DisplayX startup entry.');
end;
