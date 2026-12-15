const activeWin = require('active-win');
const os = require('os');
const { desktopCapturer, powerMonitor } = require('electron');

// After this long without keyboard/mouse input the device counts as unattended: no screenshots
// and no activity logs until someone uses it again (the server keeps one "not in use" record).
const AWAY_AFTER_SECONDS = 2 * 60 * 60;

class ActivityTracker {
  constructor(apiClient) {
    this.apiClient = apiClient;
    this.trackingInterval = null;
    this.sendInterval = null;
    this.screenshotInterval = null;
    this.activityQueue = [];
    this.currentActivity = null;
    this.lastActiveTime = Date.now();
    this.idleThreshold = 60000; // 1 minute
    this.lastScreenshot = null;
    this.away = false;
    // A capture may take longer than the one-minute schedule on a slow
    // connection. Keep one capture/upload in flight so the next interval
    // cannot create duplicate or overlapping screenshot records.
    this.isCapturingScreenshot = false;
  }

  /** Seconds since the last keyboard or mouse input on this computer. */
  systemIdleSeconds() {
    try { return powerMonitor.getSystemIdleTime(); } catch { return 0; }
  }

  start() {
    console.log('Starting activity tracking...');

    // Track activity every 5 seconds
    this.trackingInterval = setInterval(() => {
      this.trackActivity();
    }, 5000);

    // Send queued activities every 60 seconds
    this.sendInterval = setInterval(() => {
      this.sendActivities();
    }, 60000);

    // Take and upload a screenshot every minute.
    this.screenshotInterval = setInterval(() => {
      this.takeScreenshot();
    }, 60000);

    // Take first screenshot immediately
    this.takeScreenshot();
  }

  stop() {
    console.log('Stopping activity tracking...');

    if (this.trackingInterval) {
      clearInterval(this.trackingInterval);
      this.trackingInterval = null;
    }

    if (this.sendInterval) {
      clearInterval(this.sendInterval);
      this.sendInterval = null;
    }

    if (this.screenshotInterval) {
      clearInterval(this.screenshotInterval);
      this.screenshotInterval = null;
    }

    // Send remaining activities
    this.sendActivities();
  }

  async trackActivity() {
    try {
      const idleSeconds = this.systemIdleSeconds();

      // Unattended for 2h+: drop the open idle period (the server records the whole stretch as
      // one "not in use" record) and stop logging until input comes back.
      if (idleSeconds >= AWAY_AFTER_SECONDS) {
        if (!this.away) {
          console.log('Device unattended for 2h+: pausing logs and screenshots');
          this.away = true;
          this.currentActivity = null;
          this.activityQueue = this.activityQueue.filter((a) => !a.isIdle);
        }
        return;
      }
      if (this.away) {
        console.log('Device in use again: resuming tracking');
        this.away = false;
        this.currentActivity = null;
      }

      // Real idle detection: no keyboard/mouse input (a window being open is not activity).
      if (idleSeconds * 1000 > this.idleThreshold) {
        this.lastActiveTime = Date.now() - idleSeconds * 1000;
        this.handleIdleState();
        return;
      }

      const activeWindow = await activeWin();

      if (!activeWindow) {
        this.handleIdleState();
        return;
      }

      this.lastActiveTime = Date.now();

      const activity = {
        applicationName: this.getApplicationName(activeWindow.owner.name),
        windowTitle: activeWindow.title,
        url: this.extractUrl(activeWindow.title, activeWindow.owner.name),
        activityType: this.determineActivityType(activeWindow.owner.name),
      };

      // Check if this is a new activity or continuation of current
      if (this.isNewActivity(activity)) {
        // End current activity if exists
        if (this.currentActivity) {
          this.endCurrentActivity();
        }

        // Start new activity
        this.currentActivity = {
          ...activity,
          startTime: new Date().toISOString(),
        };
      }
    } catch (error) {
      console.error('Error tracking activity:', error);
    }
  }

  handleIdleState() {
    const now = Date.now();
    const idleDuration = now - this.lastActiveTime;

    if (idleDuration > this.idleThreshold) {
      // User is idle
      if (this.currentActivity && !this.currentActivity.isIdle) {
        this.endCurrentActivity();

        // Start idle activity
        this.currentActivity = {
          activityType: 'IDLE',
          applicationName: null,
          windowTitle: null,
          url: null,
          startTime: new Date().toISOString(),
          isIdle: true,
        };
      }
    }
  }

  isNewActivity(activity) {
    if (!this.currentActivity) return true;
    if (this.currentActivity.isIdle) return true;

    return (
      this.currentActivity.applicationName !== activity.applicationName ||
      this.currentActivity.windowTitle !== activity.windowTitle
    );
  }

  endCurrentActivity() {
    if (!this.currentActivity) return;

    const endTime = new Date();
    const startTime = new Date(this.currentActivity.startTime);
    const durationSeconds = Math.floor((endTime - startTime) / 1000);

    // Only log activities longer than 3 seconds
    if (durationSeconds >= 3) {
      this.activityQueue.push({
        ...this.currentActivity,
        endTime: endTime.toISOString(),
        durationSeconds,
        deviceName: os.hostname(),
        ipAddress: this.getLocalIP(),
      });
    }

    this.currentActivity = null;
  }

  async sendActivities() {
    if (this.away || this.activityQueue.length === 0) return;

    // End current activity before sending
    if (this.currentActivity) {
      this.endCurrentActivity();
    }

    const activities = [...this.activityQueue];
    this.activityQueue = [];

    console.log(`Sending ${activities.length} activities...`);

    try {
      await this.apiClient.sendActivities(activities, this.lastScreenshot, this.systemIdleSeconds());
      console.log('Activities sent successfully');

      // Clear screenshot after successful send
      this.lastScreenshot = null;
    } catch (error) {
      console.error('Failed to send activities:', error);
      // Re-queue failed activities
      this.activityQueue.unshift(...activities);
    }
  }

  getApplicationName(ownerName) {
    // Clean up application name
    return ownerName
      .replace('.exe', '')
      .replace(/\..+$/, '')
      .trim();
  }

  extractUrl(title, ownerName) {
    // Try to extract URL from browser titles
    const browsers = ['chrome', 'firefox', 'edge', 'brave', 'opera', 'safari'];
    const lowerOwner = ownerName.toLowerCase();

    if (browsers.some((browser) => lowerOwner.includes(browser))) {
      // Simple URL extraction - look for http/https in title
      const urlMatch = title.match(/(https?:\/\/[^\s]+)/);
      if (urlMatch) {
        return urlMatch[0];
      }

      // Try to extract domain from title (common pattern: "Page Title - Domain")
      const parts = title.split(' - ');
      if (parts.length > 1) {
        const lastPart = parts[parts.length - 1];
        if (lastPart.includes('.')) {
          return `https://${lastPart}`;
        }
      }
    }

    return null;
  }

  determineActivityType(ownerName) {
    const lowerOwner = ownerName.toLowerCase();

    if (
      lowerOwner.includes('chrome') ||
      lowerOwner.includes('firefox') ||
      lowerOwner.includes('edge') ||
      lowerOwner.includes('brave')
    ) {
      return 'WEBSITE_VISIT';
    }

    return 'APPLICATION_USE';
  }

  getLocalIP() {
    const interfaces = os.networkInterfaces();
    for (const devName in interfaces) {
      const iface = interfaces[devName];
      for (let i = 0; i < iface.length; i++) {
        const alias = iface[i];
        if (alias.family === 'IPv4' && !alias.internal) {
          return alias.address;
        }
      }
    }
    return '127.0.0.1';
  }

  async takeScreenshot() {
    // Unattended: no screenshot, just tell the server the device is still not in use.
    if (this.away || this.systemIdleSeconds() >= AWAY_AFTER_SECONDS) {
      try { await this.apiClient.sendHeartbeat(this.systemIdleSeconds(), { deviceName: os.hostname(), ipAddress: this.getLocalIP() }); }
      catch (error) { console.error('Failed to send heartbeat:', error); }
      return;
    }
    if (this.isCapturingScreenshot) {
      console.log('A screenshot capture is already in progress; skipping this interval');
      return;
    }

    this.isCapturingScreenshot = true;
    try {
      console.log('Taking screenshot...');

      // Capture using Electron itself. The previous screenshot-desktop helper
      // silently failed on some Windows installs, while activity logging kept
      // working. Electron's desktopCapturer is bundled with the application
      // and does not rely on the external batch capture script.
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 1280, height: 720 },
        fetchWindowIcons: false,
      });
      const source = sources[0];
      if (!source || source.thumbnail.isEmpty()) {
        throw new Error('No screen image was captured');
      }
      const imgBuffer = source.thumbnail.toJPEG(60);

      // Convert buffer to base64
      const base64Image = imgBuffer.toString('base64');

      const capturedScreenshot = {
        timestamp: new Date().toISOString(),
        image: base64Image,
      };

      // Upload immediately. Previously it waited for an activity batch, so a
      // screenshot was lost whenever the activity queue was empty.
      this.lastScreenshot = capturedScreenshot;
      const current = this.currentActivity || {};
      await this.apiClient.sendScreenshot(capturedScreenshot, this.systemIdleSeconds(), {
        windowTitle: current.windowTitle,
        applicationName: current.applicationName,
        url: current.url,
        deviceName: os.hostname(),
        ipAddress: this.getLocalIP(),
      });
      this.lastScreenshot = null;
      console.log('Screenshot captured and uploaded successfully');
    } catch (error) {
      console.error('Failed to take screenshot:', error);
    } finally {
      this.isCapturingScreenshot = false;
    }
  }
}

module.exports = ActivityTracker;
