# Desenha as imagens do instalador: o caderno do ForeverNote vira a pagina, escreve as linhas e solta o marcador.
# powershell -File release\arte.ps1      (so usa o que ja vem no Windows)
# Opcional: -Previa <pasta> grava tambem uma folha com varios quadros, para conferir.
param([string]$Previa = '')
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Threading.Tasks;

public static class Arte {
  public const int N = 60;      // quadros por volta (igual a QUADROS no .iss)
  public const int CHEIO = 54;  // quadro igual a imagem parada (igual a CHEIO no .iss)
  const int SS = 4;             // desenha 4x maior e reduz: bordas lisas

  static double Clamp(double x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  static double Ease(double x) { x = Clamp(x); return x * x * (3 - 2 * x); }
  static double Mola(double x) { x = Clamp(x); double c = 1.9; double k = x - 1; return 1 + (c + 1) * k * k * k + c * k * k; }
  static Color C(int a, int rgb) { return Color.FromArgb(Math.Max(0, Math.Min(255, a)), (rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255); }

  static GraphicsPath Caixa(float x, float y, float w, float h, float re, float rd) {
    // re/rd = raio dos cantos da esquerda/direita
    GraphicsPath p = new GraphicsPath();
    if (re > 0) p.AddArc(x, y, 2 * re, 2 * re, 180, 90); else p.AddLine(x, y, x, y);
    if (rd > 0) { p.AddArc(x + w - 2 * rd, y, 2 * rd, 2 * rd, 270, 90); p.AddArc(x + w - 2 * rd, y + h - 2 * rd, 2 * rd, 2 * rd, 0, 90); }
    else { p.AddLine(x + w, y, x + w, y + h); }
    if (re > 0) p.AddArc(x, y + h - 2 * re, 2 * re, 2 * re, 90, 90); else p.AddLine(x, y + h, x, y + h);
    p.CloseFigure();
    return p;
  }
  static Brush Grad(float x, float y, float w, float h, Color a, Color b, float ang) {
    LinearGradientBrush g = new LinearGradientBrush(new RectangleF(x - 1, y - 1, w + 2, h + 2), a, b, ang);
    g.WrapMode = WrapMode.TileFlipXY;
    return g;
  }

  // ---- o caderno, num quadro de 100 x 100 ----
  const float X0 = 26, Y0 = 17, W = 49, H = 64, LOMBADA = 11.5f;
  const float PX = X0 + LOMBADA, PW = W - LOMBADA; // a pagina
  static readonly float[] LY = { 37.5f, 48.5f, 59.5f };
  static readonly float[] LW = { 24f, 24f, 15f };

  static void Pagina(Graphics g, double[] linhas, double fita, double alfa, double sombra) {
    int a = (int)(255 * alfa);
    using (GraphicsPath p = Caixa(PX, Y0, PW, H, 0, 6.5f)) {
      using (Brush b = Grad(PX, Y0, PW, H, C(a, 0xFFFFFF), C(a, 0xD3DDF8), 65)) g.FillPath(b, p);
      if (sombra > 0) using (Brush b = new SolidBrush(C((int)(110 * sombra * alfa), 0x14204A))) g.FillPath(b, p);
    }
    for (int i = 0; i < 3; i++) {
      double k = Clamp(linhas[i]);
      if (k <= 0.01) continue;
      float w = (float)(4 + (LW[i] - 4) * k);
      using (GraphicsPath p = Caixa(PX + 6.2f, LY[i], w, 3.8f, 1.9f, 1.9f))
      using (Brush b = Grad(PX + 6.2f, LY[i], LW[i], 3.8f, C(a, 0x4F78F0), C(a, 0x8C7BFA), 0)) g.FillPath(b, p);
      if (k < 1) { // a ponta que escreve
        float cx = PX + 6.2f + w - 1.9f, cy = LY[i] + 1.9f;
        using (Brush b = new SolidBrush(C((int)(a * 0.25), 0x6E93FF))) g.FillEllipse(b, cx - 4.2f, cy - 4.2f, 8.4f, 8.4f);
        using (Brush b = new SolidBrush(C(a, 0x3157D4))) g.FillEllipse(b, cx - 2.5f, cy - 2.5f, 5, 5);
      }
    }
    if (fita > 0.02) {
      float fx = PX + PW - 14, fw = 7.6f, fh = (float)(13 * fita);
      PointF[] pts = { new PointF(fx, Y0), new PointF(fx + fw, Y0), new PointF(fx + fw, Y0 + fh), new PointF(fx + fw / 2, Y0 + fh - Math.Min(3.4f, fh * 0.5f)), new PointF(fx, Y0 + fh) };
      using (Brush b = Grad(fx, Y0, fw, 15, C(a, 0xFFC36B), C(a, 0xFF9D3C), 90)) g.FillPolygon(b, pts);
    }
  }

  static readonly double[] CHEIAS = { 1, 1, 1 };

  // t = 0..1: vira a pagina, escreve as tres linhas, solta o marcador e descansa
  static void Caderno(Graphics g, double t, bool sombraChao) {
    double vira = Ease(t / 0.27);
    double[] linhas = { Ease((t - 0.23) / 0.13), Ease((t - 0.35) / 0.13), Ease((t - 0.47) / 0.10) };
    double fita = t < 0.56 ? 0 : Mola((t - 0.56) / 0.15);
    if (sombraChao)
      for (int i = 6; i >= 1; i--)
        using (GraphicsPath p = Caixa(X0 - i * 0.8f, Y0 + 3 - i * 0.5f, W + i * 1.6f, H + i * 1.6f, 6 + i, 6 + i))
        using (Brush b = new SolidBrush(C(20, 0x000000))) g.FillPath(b, p);
    // capa de tras e folhas
    using (GraphicsPath p = Caixa(X0, Y0 + 2.6f, W + 1.4f, H, 6.5f, 6.5f))
    using (Brush b = Grad(X0, Y0, W, H + 3, C(255, 0x3C5BD0), C(255, 0x27398F), 90)) g.FillPath(b, p);
    using (GraphicsPath p = Caixa(PX, Y0 + 1.2f, PW + 0.4f, H, 0, 6.5f))
    using (Brush b = new SolidBrush(C(255, 0xA9B8E4))) g.FillPath(b, p);
    Pagina(g, linhas, fita, 1, 0);
    // sombra da folha que esta virando
    if (vira > 0 && vira < 1) {
      double c0 = Math.Cos(Math.PI * vira);
      if (c0 > 0) {
        GraphicsState s = g.Save();
        using (GraphicsPath p = Caixa(PX, Y0, PW, H, 0, 6.5f)) g.SetClip(p, CombineMode.Intersect);
        float sw = (float)(PW * c0) + 7;
        using (Brush b = Grad(PX, Y0, sw, H, C(70, 0x14204A), C(0, 0x14204A), 0)) g.FillRectangle(b, PX, Y0, sw, H);
        g.Restore(s);
      }
    }
    // lombada
    using (GraphicsPath p = Caixa(X0, Y0, LOMBADA, H, 6.5f, 0))
    using (Brush b = Grad(X0, Y0, LOMBADA, H, C(255, 0x86A3FF), C(255, 0x4467E6), 90)) g.FillPath(b, p);
    using (Brush b = Grad(X0 + LOMBADA - 3, Y0, 3, H, C(0, 0x14204A), C(80, 0x14204A), 0)) g.FillRectangle(b, X0 + LOMBADA - 3, Y0, 3, H);
    using (Pen b = new Pen(C(120, 0xDCE5FF), 0.8f)) { b.StartCap = b.EndCap = LineCap.Round; g.DrawLine(b, X0 + 3.4f, Y0 + 7, X0 + 3.4f, Y0 + H - 7); }
    // a folha antiga gira em volta da lombada e some do outro lado
    if (vira < 1) {
      double c = Math.Cos(Math.PI * vira), s = Math.Sin(Math.PI * vira);
      double alfa = c >= 0 ? 1 : Clamp(1 + c * 1.35);
      if (alfa > 0.01 && Math.Abs(c) > 0.015) {
        GraphicsState st = g.Save();
        // a borda solta sobe um pouco enquanto vira
        using (Matrix m = new Matrix((float)c, (float)(-0.26 * s), 0, 1, (float)(PX - PX * c), (float)(0.26 * s * PX))) g.MultiplyTransform(m);
        Pagina(g, c >= 0 ? CHEIAS : new double[] { 0, 0, 0 }, c >= 0 ? 1 : 0, alfa, c >= 0 ? 0.55 * s : 0.55);
        g.Restore(st);
      }
    }
  }

  static Bitmap Novo(int w, int h) { return new Bitmap(w, h, PixelFormat.Format32bppPArgb); }
  static Graphics Pronto(Bitmap b) {
    Graphics g = Graphics.FromImage(b);
    g.SmoothingMode = SmoothingMode.AntiAlias;
    g.PixelOffsetMode = PixelOffsetMode.HighQuality;
    g.InterpolationMode = InterpolationMode.HighQualityBicubic;
    return g;
  }
  static void Reduzir(Graphics g, Bitmap grande, int x, int y, int w, int h) {
    using (ImageAttributes ia = new ImageAttributes()) {
      ia.SetWrapMode(WrapMode.TileFlipXY);
      g.DrawImage(grande, new Rectangle(x, y, w, h), 0, 0, grande.Width, grande.Height, GraphicsUnit.Pixel, ia);
    }
  }

  // ---- imagem lateral ----
  // fundo com brilho azul; o pontilhado fixo evita faixas no degrade
  static Bitmap Fundo(int w, int h) {
    Bitmap b = new Bitmap(w, h, PixelFormat.Format24bppRgb);
    int[] bay = { 0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5 };
    BitmapData d = b.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.WriteOnly, b.PixelFormat);
    byte[] l = new byte[d.Stride * h];
    for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
      double dx = (x + 0.5 - w / 2.0) / (w * 0.95), dy = (y + 0.5 - h * 0.375) / (h * 0.52);
      double k = Ease(1 - Math.Sqrt(dx * dx + dy * dy)), v = (double)y / h;
      double dt = (bay[(y & 3) * 4 + (x & 3)] + 0.5) / 16.0;
      int o = y * d.Stride + x * 3;
      l[o + 2] = (byte)(15 + 1 * v + 15 * k + dt);
      l[o + 1] = (byte)(18 - 0 * v + 19 * k + dt);
      l[o] = (byte)(25 - 5 * v + 38 * k + dt);
    }
    System.Runtime.InteropServices.Marshal.Copy(l, 0, d.Scan0, l.Length);
    b.UnlockBits(d);
    return b;
  }
  public static int[] Lugar(int w) { int s = (int)Math.Round(w * 0.76); return new int[] { (w - s) / 2, (int)Math.Round(w * 0.345), s }; }

  static void Texto(Graphics g, string s, string fonte, FontStyle est, float px, float cx, float topo, int cor) {
    using (GraphicsPath p = new GraphicsPath())
    using (FontFamily f = new FontFamily(fonte)) {
      p.FillMode = FillMode.Winding; // sem furos onde os tracos da letra se cruzam
      p.AddString(s, f, (int)est, px, new PointF(0, 0), StringFormat.GenericTypographic);
      RectangleF r = p.GetBounds();
      using (Matrix m = new Matrix()) { m.Translate(cx - r.X - r.Width / 2, topo); p.Transform(m); }
      using (Brush b = new SolidBrush(C(255, cor))) g.FillPath(b, p);
    }
  }
  // Inter, como nos outros instaladores; sem ela, a letra do Windows
  static string Fonte() { try { using (FontFamily f = new FontFamily("Inter")) return "Inter"; } catch (ArgumentException) { return "Segoe UI"; } }
  static Bitmap Cena(int s, double t) {
    Bitmap b = Novo(s * SS, s * SS);
    using (Graphics g = Pronto(b)) { g.ScaleTransform(s * SS / 100f, s * SS / 100f); Caderno(g, t, true); }
    return b;
  }
  static Bitmap Base(int w, int h) { // fundo + textos
    Bitmap b = Fundo(w, h);
    using (Bitmap t = Novo(w * SS, h * SS)) {
      using (Graphics g = Pronto(t)) {
        g.ScaleTransform(SS, SS);
        Texto(g, "ForeverNote", Fonte(), FontStyle.Bold, w * 0.122f, w / 2f, h * 0.585f, 0xF1F4FB);
        Texto(g, "by revmpt", Fonte(), FontStyle.Regular, w * 0.066f, w / 2f, h * 0.666f, 0x8D95A5);
      }
      using (Graphics g = Pronto(b)) Reduzir(g, t, 0, 0, w, h);
    }
    return b;
  }
  static Bitmap Recorte(Bitmap fundo, int w, double t) { // so a parte que se mexe
    int[] l = Lugar(w);
    Bitmap b = new Bitmap(l[2], l[2], PixelFormat.Format24bppRgb);
    using (Graphics g = Graphics.FromImage(b)) g.DrawImage(fundo, new Rectangle(0, 0, l[2], l[2]), l[0], l[1], l[2], l[2], GraphicsUnit.Pixel);
    using (Graphics g = Pronto(b)) using (Bitmap c = Cena(l[2], t)) Reduzir(g, c, 0, 0, l[2], l[2]);
    return b;
  }

  // ---- icone do topo: o bloco azul do app ----
  static Bitmap Icone(int s, double t) {
    Bitmap b = new Bitmap(s, s, PixelFormat.Format24bppRgb);
    using (Bitmap a = Novo(s * SS, s * SS)) {
      using (Graphics g = Pronto(a)) {
        g.ScaleTransform(s * SS / 100f, s * SS / 100f);
        using (GraphicsPath p = Caixa(4, 4, 92, 92, 22, 22)) {
          using (Brush f = Grad(4, 4, 92, 92, C(255, 0x5A7DF0), C(255, 0x2F48BC), 90)) g.FillPath(f, p);
          g.SetClip(p);
          g.TranslateTransform(-0.5f, 0.5f);
          Caderno(g, t, false);
        }
      }
      using (Graphics g = Pronto(b)) { g.Clear(C(255, 0x2B2B2B)); Reduzir(g, a, 0, 0, s, s); }
    }
    return b;
  }

  static void Gravar(Bitmap b, string f) { b.SetResolution(96, 96); b.Save(f, ImageFormat.Bmp); }

  public static void Tudo(string dir) {
    string anim = Path.Combine(dir, "anim");
    Directory.CreateDirectory(anim);
    foreach (string f in Directory.GetFiles(anim, "*.bmp")) File.Delete(f);
    double ok = (double)CHEIO / N;
    int[][] lados = { new[] { 164, 314 }, new[] { 205, 392 }, new[] { 246, 471 }, new[] { 287, 549 }, new[] { 328, 628 }, new[] { 410, 785 } };
    foreach (int[] l in lados) using (Bitmap b = Base(l[0], l[1])) {
      if (l[0] == 164 || l[0] == 246 || l[0] == 328) {
        int[] p = Lugar(l[0]);
        Console.WriteLine("GW " + l[0] + " GH " + l[1] + " GX " + p[0] + " GY " + p[1] + " GS " + p[2]);
        object trava = new object();
        Parallel.For(0, N, i => {
          Bitmap fundo; lock (trava) fundo = (Bitmap)b.Clone();
          using (fundo) using (Bitmap q = Recorte(fundo, l[0], (double)i / N)) Gravar(q, Path.Combine(anim, "w" + l[0] + "-" + i.ToString("00") + ".bmp"));
        });
      }
      using (Bitmap r = Recorte(b, l[0], ok)) {
        int[] p = Lugar(l[0]);
        using (Graphics g = Graphics.FromImage(b)) g.DrawImage(r, new Rectangle(p[0], p[1], p[2], p[2]), 0, 0, p[2], p[2], GraphicsUnit.Pixel);
      }
      Gravar(b, Path.Combine(dir, "wizard-" + l[0] + ".bmp"));
    }
    foreach (int s in new[] { 55, 69, 82, 96, 110, 138 }) using (Bitmap b = Icone(s, ok)) Gravar(b, Path.Combine(dir, "small-" + s + ".bmp"));
    foreach (int s in new[] { 55, 82, 110 }) Parallel.For(0, N, i => {
      using (Bitmap b = Icone(s, (double)i / N)) Gravar(b, Path.Combine(anim, "s" + s + "-" + i.ToString("00") + ".bmp"));
    });
  }

  public static void Folha(string dir, string saida) {
    int[] q = { 0, 3, 6, 8, 10, 13, 17, 23, 30, 35, 38, 54 };
    using (Bitmap f = new Bitmap(340 + 6 * 260, 640)) using (Graphics g = Graphics.FromImage(f)) {
      g.Clear(Color.FromArgb(43, 43, 43));
      using (Image i = Image.FromFile(Path.Combine(dir, "wizard-328.bmp"))) g.DrawImage(i, 0, 0, 328, 628);
      for (int k = 0; k < 12; k++) {
        int x = 340 + (k % 6) * 260, y = (k / 6) * 256;
        using (Image i = Image.FromFile(Path.Combine(dir, "anim\\w328-" + q[k].ToString("00") + ".bmp"))) g.DrawImage(i, x, y, 249, 249);
        using (Image i = Image.FromFile(Path.Combine(dir, "anim\\s110-" + q[k].ToString("00") + ".bmp"))) g.DrawImage(i, 340 + k * 122, 520, 110, 110);
      }
      f.Save(saida, ImageFormat.Png);
    }
  }
}
'@
$dir = Join-Path $PSScriptRoot 'setup'
[Arte]::Tudo($dir)
if ($Previa) { [Arte]::Folha($dir, (Join-Path (Resolve-Path $Previa).Path 'previa-instalador.png')) }
Write-Host 'ok'
