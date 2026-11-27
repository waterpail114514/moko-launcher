package dev.modmind.moko;

import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.server.ServerListPingEvent;
import org.bukkit.plugin.java.JavaPlugin;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Properties;
import java.util.Timer;
import java.util.TimerTask;

/** A temporary status marker; the directory still checks the public Minecraft endpoint itself. */
public final class MokoClaim extends JavaPlugin implements Listener {
    private volatile boolean active;
    private long expiresAt;
    private String marker;
    private Timer timer;

    @Override public void onEnable() {
        try {
            Properties properties = new Properties();
            try (InputStream in = getResource("moko-claim.properties")) { properties.load(in); }
            marker = properties.getProperty("challenge", "");
            String claim = properties.getProperty("claimId", "");
            expiresAt = Long.parseLong(properties.getProperty("expiresAt", "0"));
            if (!marker.matches("moko-claim:[a-f0-9]{64}") || !claim.matches("[a-f0-9]{64}") ||
                expiresAt <= System.currentTimeMillis() || expiresAt > System.currentTimeMillis() + 660000) {
                getLogger().info("Moko claim has expired. You can remove this plugin."); return;
            }
            active = true;
            getServer().getPluginManager().registerEvents(this, this);
            final URL status = new URL("https://mmdesktop.cn-nb1.rains3.com/moko/claims/" + claim + ".json");
            timer = new Timer("Moko claim status", true);
            timer.schedule(new TimerTask() {
                @Override public void run() {
                    if (System.currentTimeMillis() >= expiresAt) { finish(); return; }
                    HttpURLConnection connection = null;
                    try {
                        connection = (HttpURLConnection) status.openConnection();
                        connection.setConnectTimeout(3000); connection.setReadTimeout(3000);
                        connection.setInstanceFollowRedirects(false); connection.setUseCaches(false);
                        connection.setRequestProperty("User-Agent", "MokoServerClaim/1.0");
                        if (connection.getResponseCode() != 200) return;
                        byte[] bytes = new byte[2048]; int count;
                        try (InputStream input = connection.getInputStream()) { count = input.read(bytes); }
                        if (count > 0 && new String(bytes, 0, count, StandardCharsets.UTF_8).matches("(?s).*\"verified\"\\s*:\\s*true.*")) finish();
                    } catch (Exception ignored) { /* The temporary marker still expires locally. */ }
                    finally { if (connection != null) connection.disconnect(); }
                }
            }, 2000, 5000);
            getLogger().info("Moko verification ready. Confirm the claim in Moko Launcher.");
        } catch (Exception error) { getLogger().warning("Moko claim file is invalid. Download a new verifier from Moko Launcher."); }
    }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void onPing(ServerListPingEvent event) {
        if (active && System.currentTimeMillis() < expiresAt) event.setMotd(marker);
    }
    private void finish() { active = false; if (timer != null) timer.cancel(); }
    @Override public void onDisable() { finish(); }
}
