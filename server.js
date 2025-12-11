// server.js
require('dotenv').config();
const express = require('express');

const {
  getChannelIdByName,
  postOpportunityToCanvas
} = require('./slack-handler');

const { standardizeChannelName } = require('./utils');

const SLACK_BOT_TOKEN = process.env.SLACK_BOT_TOKEN;

if (!SLACK_BOT_TOKEN) {
  console.error('FATAL: SLACK_BOT_TOKEN missing in .env');
  process.exit(1);
}

const app = express();
const port = process.env.PORT || 3000;

app.use(express.json());

app.post('/zoho-opportunity-webhook', async (req, res) => {
  console.log('Zoho webhook received');

  const opportunityData = req.body;

  // Handle both old and new Zoho webhook formats
  const companyName =
    opportunityData.Account_Name?.name ||
    opportunityData.Account_Name ||
    opportunityData.account_name ||
    null;

  if (!companyName) {
    return res.status(400).json({ error: 'Missing Account_Name in payload' });
  }

  try {
    const channelId = await getChannelIdByName(companyName, SLACK_BOT_TOKEN);

    if (channelId) {
      await postOpportunityToCanvas(channelId, opportunityData, SLACK_BOT_TOKEN);
      res.json({ success: true, message: `Canvas updated for ${companyName}` });
    } else {
      console.warn(`No Slack channel found for company: ${companyName}`);
      res.json({ success: false, message: 'Channel not found' });
    }
  } catch (error) {
    console.error('Webhook processing error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.listen(port, () => {
  console.log(`Server running on http://localhost:${port}`);
});