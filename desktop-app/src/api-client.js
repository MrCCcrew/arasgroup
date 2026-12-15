const fetch = require('node-fetch');

class ApiClient {
  constructor(apiUrl, userId, authToken) {
    this.apiUrl = apiUrl;
    this.userId = userId;
    this.authToken = authToken;
  }

  async sendActivities(activities, screenshot = null, idleSeconds = null) {
    const logs = activities.map((activity) => ({
      userId: this.userId,
      activityType: activity.activityType,
      windowTitle: activity.windowTitle,
      applicationName: activity.applicationName,
      url: activity.url,
      startTime: activity.startTime,
      endTime: activity.endTime,
      durationSeconds: activity.durationSeconds,
      isIdle: activity.isIdle || false,
      deviceName: activity.deviceName,
      ipAddress: activity.ipAddress,
      authToken: this.authToken,
    }));

    const payload = { logs };
    // Seconds since the last keyboard/mouse input; the server uses it to detect an unattended device.
    if (typeof idleSeconds === 'number') payload.idleSeconds = idleSeconds;

    // Add screenshot if available
    if (screenshot) {
      payload.screenshot = screenshot;
    }

    const response = await fetch(`${this.apiUrl}/api/activity-logs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const data = await response.json();

    if (!data.success) {
      throw new Error(data.error || 'Failed to send activities');
    }

    return data;
  }

  async sendScreenshot(screenshot, idleSeconds, activity = {}) {
    const timestamp = screenshot.timestamp;
    return this.sendActivities([
      {
        userId: this.userId,
        activityType: 'ACTIVE',
        windowTitle: activity.windowTitle || null,
        applicationName: activity.applicationName || null,
        url: activity.url || null,
        startTime: timestamp,
        endTime: timestamp,
        durationSeconds: 0,
        isIdle: false,
        deviceName: activity.deviceName || null,
        ipAddress: activity.ipAddress || null,
        authToken: this.authToken,
      },
    ], screenshot, idleSeconds);
  }

  /** Unattended device: one tiny record, no screenshot, so the server can extend its "not in use" record. */
  async sendHeartbeat(idleSeconds, device = {}) {
    const now = new Date().toISOString();
    return this.sendActivities([{ activityType: 'IDLE', startTime: now, endTime: now, durationSeconds: 0, isIdle: true, deviceName: device.deviceName || null, ipAddress: device.ipAddress || null }], null, idleSeconds);
  }
}

module.exports = ApiClient;
