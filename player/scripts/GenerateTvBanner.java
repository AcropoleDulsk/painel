import java.awt.*;
import java.awt.image.BufferedImage;
import java.io.File;
import javax.imageio.ImageIO;

public final class GenerateTvBanner {
  public static void main(String[] args) throws Exception {
    var logo = ImageIO.read(new File("assets/product-logo.png"));
    var banner = new BufferedImage(320, 180, BufferedImage.TYPE_INT_ARGB);
    var g = banner.createGraphics();
    g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
    g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
    g.setColor(new Color(7, 11, 19));
    g.fillRect(0, 0, 320, 180);
    g.drawImage(logo, 34, 50, 80, 80, null);
    g.setColor(Color.WHITE);
    g.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 24));
    g.drawString("Painel Digital", 132, 84);
    g.drawString("Player", 132, 112);
    g.dispose();
    var output = new File("android/app/src/main/res/drawable-xhdpi/tv_banner.png");
    output.getParentFile().mkdirs();
    ImageIO.write(banner, "png", output);
  }
}
