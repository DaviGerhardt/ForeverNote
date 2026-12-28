; Instalador do ForeverNote (Inno Setup 6.6 ou mais novo) - montado pelo GitHub Actions
; ISCC /DAppVer=2.9.5 /DSrcDir=<pasta ForeverNote> /DOutDir=<saida> ForeverNote.iss

#ifndef AppVer
  #define AppVer "0.0.0"
#endif
#define AppId "{{8E3A5C2B-6F1D-4B7A-9C3E-2D5F7A1B9C40}"
#define AppUMID "com.forevernote.app"

[Setup]
AppId={#AppId}
AppName=ForeverNote
AppVersion={#AppVer}
AppVerName=ForeverNote {#AppVer}
AppPublisher=revmpt
AppPublisherURL=https://github.com/DaviGerhardt/ForeverNote
AppSupportURL=https://github.com/DaviGerhardt/ForeverNote
AppUpdatesURL=https://github.com/DaviGerhardt/ForeverNote/releases
AppCopyright=by revmpt
VersionInfoVersion={#AppVer}
VersionInfoProductName=ForeverNote
VersionInfoDescription=Instalador do ForeverNote
VersionInfoCompany=revmpt
; instalado na pasta do usuário: não pede administrador e as atualizações automáticas conseguem gravar
DefaultDirName={localappdata}\Programs\ForeverNote
PrivilegesRequired=lowest
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableWelcomePage=no
DisableReadyPage=no
ShowLanguageDialog=no
UsePreviousTasks=yes
CloseApplications=no
OutputDir={#OutDir}
OutputBaseFilename=ForeverNote-Setup-v{#AppVer}
SetupIconFile=..\..\app\build\icon.ico
UninstallDisplayIcon={app}\ForeverNote.exe
UninstallDisplayName=ForeverNote
WizardStyle=modern dark
WizardSizePercent=100
WizardImageFile=wizard-164.bmp,wizard-205.bmp,wizard-246.bmp,wizard-287.bmp,wizard-328.bmp,wizard-410.bmp
WizardSmallImageFile=small-55.bmp,small-69.bmp,small-82.bmp,small-96.bmp,small-110.bmp,small-138.bmp
WizardImageStretch=yes
Compression=lzma2/ultra64
SolidCompression=yes
LZMAUseSeparateProcess=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "pt"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

[Messages]
pt.SetupWindowTitle=Instalar o ForeverNote
pt.WelcomeLabel1=Bem-vindo ao ForeverNote
pt.WelcomeLabel2=Notas, roteiros, tarefas e moodboards, sincronizados com o celular.%n%nVamos colocar o ForeverNote {#AppVer} no seu computador.
pt.SelectTasksDesc=Do jeito que você preferir.
pt.SelectTasksLabel2=Marque o que quiser e clique em Avançar.
pt.WizardReady=Pronto para instalar
pt.ReadyLabel1=Falta só um clique.
pt.ReadyLabel2a=Confira e clique em Instalar.
pt.ReadyLabel2b=Confira e clique em Instalar.
pt.ButtonNext=&Avançar >
pt.FinishedHeadingLabel=Tudo pronto!
pt.FinishedLabel=O ForeverNote foi instalado.%n%nEle se atualiza sozinho sempre que sair uma versão nova.
pt.FinishedLabelNoIcons=O ForeverNote foi instalado.%n%nEle se atualiza sozinho sempre que sair uma versão nova.
pt.ConfirmUninstall=Remover o ForeverNote deste computador?%n%nSuas notas NÃO são apagadas: elas continuam em Documentos\ForeverNote (e na nuvem, se a sincronização estiver ligada).
pt.UninstalledAll=O ForeverNote foi removido.%n%nSuas notas continuam em Documentos\ForeverNote.

[Tasks]
Name: "desktopicon"; Description: "Criar atalho na Área de Trabalho"; GroupDescription: "Atalhos:"

[InstallDelete]
; o app inteiro é reinstalado (remove arquivos de versões antigas)
Type: filesandordirs; Name: "{app}\resources\app"

[Files]
; quadros do caderno animado (só para a tela do instalador; ficam no topo para abrir rápido)
Source: "anim\*.bmp"; Flags: dontcopy
Source: "{#SrcDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\ForeverNote"; Filename: "{app}\ForeverNote.exe"; WorkingDir: "{app}"; Comment: "Notas, roteiros e moodboards"; AppUserModelID: "{#AppUMID}"
Name: "{autodesktop}\ForeverNote"; Filename: "{app}\ForeverNote.exe"; WorkingDir: "{app}"; Comment: "Notas, roteiros e moodboards"; AppUserModelID: "{#AppUMID}"; Tasks: desktopicon

[Run]
Filename: "{app}\ForeverNote.exe"; Description: "Abrir o ForeverNote agora"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
Type: filesandordirs; Name: "{app}"

[Code]
const
  QUADROS = 60;
  CHEIO = 54; // quadro igual à imagem parada: a animação começa por ele, sem salto
type
  TAnim = record
    Pagina: TWinControl;
    X, Y, W, H, BW, BH: Integer;
    Q: array of LongWord;
  end;
var
  ModoPage: TInputOptionWizardPage;
  DesinstStr, VersaoAnt: String;
  Desinstalou: Boolean;
  // animação: o caderno vira a página, escreve e solta o marcador
  Boas, Fim, Topo: TAnim;
  Quadro, Passo: Integer;
  TopoNaTela: Boolean;
  Relogio: LongWord;

function SetTimer(hWnd, nIDEvent, uElapse, lpTimerFunc: LongWord): LongWord; external 'SetTimer@user32.dll stdcall';
function KillTimer(hWnd, uIDEvent: LongWord): BOOL; external 'KillTimer@user32.dll stdcall';
function IsWindowVisible(J: HWND): BOOL; external 'IsWindowVisible@user32.dll stdcall';
function GetDC(J: HWND): LongWord; external 'GetDC@user32.dll stdcall';
function ReleaseDC(J: HWND; DC: LongWord): Integer; external 'ReleaseDC@user32.dll stdcall';
function LoadImage(Inst: LongWord; Nome: String; Tipo: LongWord; CX, CY: Integer; Modo: LongWord): LongWord; external 'LoadImageW@user32.dll stdcall';
function CreateCompatibleDC(DC: LongWord): LongWord; external 'CreateCompatibleDC@gdi32.dll stdcall';
function DeleteDC(DC: LongWord): BOOL; external 'DeleteDC@gdi32.dll stdcall';
function SelectObject(DC, Obj: LongWord): LongWord; external 'SelectObject@gdi32.dll stdcall';
function SetStretchBltMode(DC: LongWord; Modo: Integer): Integer; external 'SetStretchBltMode@gdi32.dll stdcall';
function StretchBlt(D: LongWord; X, Y, W, H: Integer; O: LongWord; OX, OY, OW, OH: Integer; Rop: LongWord): BOOL; external 'StretchBlt@gdi32.dll stdcall';

function Dois(N: Integer): String;
begin
  Result := IntToStr(N);
  if N < 10 then Result := '0' + Result;
end;

// carrega os quadros de um tamanho; qualquer falha = sem animação (o instalador segue igual)
procedure Carregar(Pre: String; BW, BH: Integer; var A: TAnim);
var I: Integer; F: String;
begin
  try
    A.BW := BW; A.BH := BH;
    SetArrayLength(A.Q, QUADROS);
    for I := 0 to QUADROS - 1 do
    begin
      F := Pre + '-' + Dois(I) + '.bmp';
      ExtractTemporaryFile(F);
      A.Q[I] := LoadImage(0, ExpandConstant('{tmp}\') + F, 0, 0, 0, $2010);
      if A.Q[I] = 0 then RaiseException(F);
    end;
  except
    SetArrayLength(A.Q, 0);
  end;
end;

// Pinta o quadro de uma vez por cima da imagem parada. Trocar o Bitmap de um TBitmapImage apaga a área
// antes de desenhar, e a imagem pisca.
procedure Pintar(var A: TAnim);
var DC, M, Velho: LongWord;
begin
  if GetArrayLength(A.Q) = 0 then Exit;
  if not IsWindowVisible(A.Pagina.Handle) then Exit;
  DC := GetDC(A.Pagina.Handle);
  if DC = 0 then Exit;
  M := CreateCompatibleDC(DC);
  Velho := SelectObject(M, A.Q[Quadro]);
  SetStretchBltMode(DC, 4);
  StretchBlt(DC, A.X, A.Y, A.W, A.H, M, 0, 0, A.BW, A.BH, $CC0020);
  SelectObject(M, Velho);
  DeleteDC(M);
  ReleaseDC(A.Pagina.Handle, DC);
end;

procedure Girar(H, Msg, Id, Tempo: LongWord);
begin
  try
    Quadro := (Quadro + Passo) mod QUADROS;
    Pintar(Boas);
    Pintar(Fim);
    if WizardForm.WizardSmallBitmapImage.Visible then Pintar(Topo);
  except
    KillTimer(0, Relogio);
    Relogio := 0;
  end;
end;

// GX, GY, GS: onde fica a cena na imagem lateral de GW x GH (release/arte.ps1 mostra os números)
procedure Lugar(var A: TAnim; B: TBitmapImage; GX, GY, GS, GW, GH: Integer);
begin
  A.Pagina := B.Parent;
  A.X := B.Left + (GX * B.Width + GW div 2) div GW;
  A.Y := B.Top + (GY * B.Height + GH div 2) div GH;
  A.W := (GS * B.Width + GW div 2) div GW;
  A.H := (GS * B.Height + GH div 2) div GH;
end;

procedure IniciarAnimacao();
var W, S, GW, GH, GX, GY, GS: Integer;
begin
  try
    W := WizardForm.WizardBitmapImage.Width;
    if W <= 170 then begin GW := 164; GH := 314; GX := 19; GY := 57; GS := 125; end
    else if W <= 250 then begin GW := 246; GH := 471; GX := 29; GY := 85; GS := 187; end
    else begin GW := 328; GH := 628; GX := 39; GY := 113; GS := 249; end;
    Carregar('w' + IntToStr(GW), GS, GS, Boas);
    Lugar(Boas, WizardForm.WizardBitmapImage, GX, GY, GS, GW, GH);
    Fim.Q := Boas.Q; Fim.BW := GS; Fim.BH := GS;
    Lugar(Fim, WizardForm.WizardBitmapImage2, GX, GY, GS, GW, GH);
    W := WizardForm.WizardSmallBitmapImage.Width;
    if W <= 60 then S := 55 else if W <= 90 then S := 82 else S := 110;
    Carregar('s' + IntToStr(S), S, S, Topo);
    Lugar(Topo, WizardForm.WizardSmallBitmapImage, 0, 0, 1, 1, 1);
    // uma volta a cada 3 segundos; instalando, 2 vezes mais rápido
    Passo := 1;
    Quadro := CHEIO;
    Relogio := SetTimer(0, 0, 50, CreateCallback(@Girar));
  except
    Relogio := 0;
  end;
end;

// Volta ao quadro da imagem parada só quando uma imagem acabou de aparecer (ela é desenhada parada primeiro).
// Entre páginas com o ícone no topo ele já está na tela: a animação continua de onde estava, sem pulo.
procedure CurPageChanged(CurPageID: Integer);
var Dentro: Boolean;
begin
  Dentro := (CurPageID <> wpWelcome) and (CurPageID <> wpFinished);
  if not (Dentro and TopoNaTela) then Quadro := CHEIO;
  TopoNaTela := Dentro;
  if CurPageID = wpInstalling then Passo := 2 else Passo := 1;
end;

procedure DeinitializeSetup();
begin
  if Relogio <> 0 then KillTimer(0, Relogio);
  Relogio := 0;
end;

// já tem um ForeverNote? Vale também para quem instalou pelo .bat antigo (sem registro no Windows).
// A versão vem do package.json: a atualização automática troca o app sem mexer no registro.
function JaInstalado(): Boolean;
var M: AnsiString; S, Pasta: String; P: Integer;
begin
  if not RegQueryStringValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{8E3A5C2B-6F1D-4B7A-9C3E-2D5F7A1B9C40}_is1', 'UninstallString', DesinstStr) then DesinstStr := '';
  VersaoAnt := '';
  Pasta := WizardDirValue();
  Result := FileExists(Pasta + '\ForeverNote.exe');
  if not Result then Exit;
  if not LoadStringFromFile(Pasta + '\resources\app\package.json', M) then Exit;
  S := String(M);
  P := Pos('"version"', S);
  if P = 0 then Exit;
  S := Copy(S, P + 9, 40);
  P := Pos('"', S);
  if P = 0 then Exit;
  S := Copy(S, P + 1, 30);
  P := Pos('"', S);
  if P > 1 then VersaoAnt := Copy(S, 1, P - 1);
end;

// instalado de novo: escolher entre atualizar e desinstalar
procedure InitializeWizard();
var Sub, Acao: String; A, B: Int64;
begin
  if WizardSilent() then Exit;
  IniciarAnimacao();
  if not JaInstalado() then Exit;
  Acao := 'Atualizar o ForeverNote para a versão {#AppVer}';
  if VersaoAnt <> '' then
  begin
    Sub := 'Instalado: versão ' + VersaoAnt + '   ·   Este instalador: versão {#AppVer}';
    if StrToVersion(VersaoAnt, A) and StrToVersion('{#AppVer}', B) then
    begin
      if ComparePackedVersion(A, B) = 0 then Acao := 'Reinstalar o ForeverNote {#AppVer}';
      if ComparePackedVersion(A, B) > 0 then Acao := 'Voltar para a versão {#AppVer} (a sua é mais nova)';
    end;
  end else Sub := 'Este instalador: versão {#AppVer}';
  ModoPage := CreateInputOptionPage(wpWelcome, 'O ForeverNote já está neste computador', Sub,
    'O que você quer fazer? Suas notas, seu login e seus ajustes ficam como estão.', True, False);
  ModoPage.Add(Acao);
  if DesinstStr <> '' then ModoPage.Add('Desinstalar o ForeverNote');
  ModoPage.SelectedValueIndex := 0;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var R: Integer;
begin
  Result := True;
  if (ModoPage = nil) or (CurPageID <> ModoPage.ID) or (ModoPage.SelectedValueIndex <> 1) then Exit;
  Result := False;
  if MsgBox('Desinstalar o ForeverNote?' + #13#10 + #13#10 + 'Suas notas NÃO são apagadas: elas continuam em Documentos\ForeverNote.', mbConfirmation, MB_YESNO) <> IDYES then Exit;
  if not Exec(RemoveQuotes(DesinstStr), '/SILENT /NORESTART', '', SW_SHOW, ewWaitUntilTerminated, R) then
  begin
    MsgBox('Não consegui abrir o desinstalador. Use Configurações do Windows › Aplicativos › ForeverNote.', mbError, MB_OK);
    Exit;
  end;
  if R <> 0 then Exit;
  MsgBox('O ForeverNote foi removido.' + #13#10 + 'Suas notas continuam em Documentos\ForeverNote.', mbInformation, MB_OK);
  Desinstalou := True;
  WizardForm.Close;
end;

procedure CancelButtonClick(CurPageID: Integer; var Cancel, Confirm: Boolean);
begin
  if Desinstalou then Confirm := False;
end;

// resumo antes de instalar
function UpdateReadyMemo(Space, NewLine, MemoUserInfoInfo, MemoDirInfo, MemoTypeInfo, MemoComponentsInfo, MemoGroupInfo, MemoTasksInfo: String): String;
begin
  Result := 'ForeverNote {#AppVer}' + NewLine + NewLine;
  if MemoTasksInfo <> '' then Result := Result + MemoTasksInfo + NewLine + NewLine;
  Result := Result + 'Suas notas:' + NewLine + Space + 'Documentos\ForeverNote (não são tocadas)';
  if ModoPage <> nil then
    Result := Result + NewLine + NewLine + 'Se o ForeverNote estiver aberto, ele será fechado para atualizar.';
end;

procedure FecharApp();
var R: Integer;
begin
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/im ForeverNote.exe /f', '', SW_HIDE, ewWaitUntilTerminated, R);
  Sleep(700);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  FecharApp();
  Result := '';
end;

function InitializeUninstall(): Boolean;
begin
  FecharApp();
  Result := True;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var K: String;
begin
  if CurUninstallStep = usPostUninstall then
  begin
    { tira o "abrir com o Windows", se estava ligado }
    K := 'Software\Microsoft\Windows\CurrentVersion\Run';
    RegDeleteValue(HKCU, K, '{#AppUMID}');
    RegDeleteValue(HKCU, K, 'ForeverNote');
    RegDeleteValue(HKCU, K, 'electron.app.ForeverNote');
    { atalhos antigos criados pelo próprio app (instalação pelo .bat) }
    DeleteFile(ExpandConstant('{userdesktop}\ForeverNote.lnk'));
    DeleteFile(ExpandConstant('{userprograms}\ForeverNote.lnk'));
  end;
end;
