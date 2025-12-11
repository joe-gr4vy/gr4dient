// slack-handler.js
// FIXED: Create with conversations.canvases.create (channel tab), edit with canvases.edit (works for channel canvases)

const axios = require('axios');
const { standardizeChannelName, delay } = require('./utils');

const canvasCache = new Map(); // Caches channelId → canvasId

async function getChannelIdByName(companyName, token) {
  const targetName = standardizeChannelName(companyName);
  let cursor = undefined;
  let totalChannelsChecked = 0;

  while (true) {
    try {
      const res = await axios.get('https://slack.com/api/conversations.list', {
        params: { types: 'public_channel,private_channel', limit: 200, cursor },
        headers: { Authorization: `Bearer ${token}` }
      });

      if (!res.data.ok) {
        console.error('conversations.list error:', res.data.error);
        return null;
      }

      totalChannelsChecked += res.data.channels.length;
      console.log(`Checking Batch (Total Checked: ${totalChannelsChecked})...`);

      const channel = res.data.channels.find(ch => ch.name === targetName);
      if (channel) {
        console.log(`SUCCESS: Channel found: #${targetName} → ${channel.id} after checking ${totalChannelsChecked} channels.`);
        return channel.id;
      }

      cursor = res.data.response_metadata?.next_cursor;
      if (!cursor) break;
      await delay(600); // Backoff delay
    } catch (err) {
      if (err.response?.status === 429) {
        console.warn('Rate limited (429) – waiting 60s');
        await delay(60000); // Wait 60 seconds on hard limit
        continue;
      }
      console.error('Channel search error:', err.message);
      return null;
    }
  }
  return null;
}

async function postOpportunityToCanvas(channelId, opportunityData, token) {
  const companyName =
    opportunityData.Account_Name?.name ||
    opportunityData.Account_Name ||
    opportunityData.account_name ||
    'Unknown Company';

  let canvasId = canvasCache.get(channelId);

  // 1. Try to look up the Canvas ID using the non-paginated lookup (if it exists)
  if (!canvasId) {
      try {
          const lookupRes = await axios.get('https://slack.com/api/conversations.canvases.lookup', {
              headers: { Authorization: `Bearer ${token}` },
              params: { channel_id: channelId }
          });
          if (lookupRes.data.ok && lookupRes.data.canvas_ids.length > 0) {
              canvasId = lookupRes.data.canvas_ids[0];
              console.log(`Found existing Canvas ID via lookup: ${canvasId}`);
          }
      } catch(err) {
          console.warn('Initial canvas lookup failed, proceeding to creation attempt.');
      }
  }


  // 2. If no Canvas ID is found, create the channel Canvas
  if (!canvasId) {
    canvasId = await createChannelCanvas(channelId, companyName, token);
    if (canvasId) canvasCache.set(channelId, canvasId);
  }

  // 3. Update the Canvas and notify the channel
  if (canvasId) {
    await updateChannelCanvas(canvasId, opportunityData, token);  
    await notifyChannelWithCanvasLink(channelId, canvasId, opportunityData, token);
  }
}

async function createChannelCanvas(channelId, companyName, token) {
  // --- CORRECTED: "Opportunity" instead of "Opportunities" ---
  const initialMarkdown = `# :briefcase: ${companyName} Opportunity
  
:calendar: **Last Synced:** _${new Date().toLocaleString()}_
  
| Deal Name                     | :rocket: Stage | :moneybag: Amount | :date: Close Date |
|-------------------------------|------------------|-------------------|-------------------|
| No opportunity yet.           | —              | —                 | —                 |
  
*Access the live opportunity table by clicking the Canvas tab in the channel header.*`;

  try {
    const res = await axios.post('https://slack.com/api/conversations.canvases.create', {
      channel_id: channelId,
      // --- CORRECTED: "Opportunity" in Canvas Tab Title ---
      title: `${companyName} — Live Opportunity`,
      document_content: { type: 'markdown', markdown: initialMarkdown }
    }, {
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    });

    if (!res.data.ok) {
      console.error('Channel canvas creation failed:', res.data);
      return null;
    }

    const canvasId = res.data.canvas_id;
    console.log(`Channel canvas created in ${channelId}: ${canvasId}`);
    console.log(`Access via canvas tab in the channel header`);

    return canvasId;
  } catch (err) {
    console.error('createChannelCanvas error:', err.response?.data || err.message);
    return null;
  }
}

// FIXED: Use canvases.edit for updates (works for channel canvases too)
async function updateChannelCanvas(canvasId, opportunityData, token) {
  const dealName = opportunityData.Deal_Name?.name || opportunityData.Deal_Name || 'Untitled Deal';
  const stage = opportunityData.Stage || '—';
  const amount = opportunityData.Amount ? `$${Number(opportunityData.Amount).toLocaleString()}` : '—';
  const closeDate = opportunityData.Closing_date || '—'; 
  const website = opportunityData.Website || '—';         
  const nextStep = opportunityData.Next_step || '—';       
  const lostReason = opportunityData.Lost_reason || '—';    
  const platformDeal = opportunityData.Platform_deal || 'No'; 

  const dealId = opportunityData.id || opportunityData.id || 'unknown'; 
  const zohoLink = `https://crm.zoho.com/crm/EntityInfo.do?module=Deals&id=${dealId}`;
  const safeDealName = dealName.replace(/\|/g, '\\|');
  
  // Conditionally create the Next Steps/Lost Reason section content
  let nextStepSection = '';
  if (stage.toLowerCase().includes('lost') && lostReason !== '—') {
      nextStepSection = `
---
## :x: LOST REASON
* ${lostReason}`;
  } else if (nextStep !== '—') {
      nextStepSection = `
---
## :arrow_forward: NEXT STEP
* ${nextStep}`;
  }

  // Fix for Website Link: Ensure it has a protocol (https://) to be clickable in Slack Canvas
  const clickableWebsite = website.startsWith('http') ? website : `https://${website}`;

  // --- REVISED MARKDOWN WITH FINAL PROFESSIONAL STYLING ---
  const markdown = `# :briefcase: ${opportunityData.Account_Name?.name || opportunityData.Account_Name || 'Company'} Opportunity

:calendar: **Last Synced:** _${new Date().toLocaleString()}_

---
## :clipboard: KEY DETAILS

| Deal Name                     | :rocket: Stage | :moneybag: Amount | :date: Close Date |
|-------------------------------|------------------|-------------------|-------------------|
| [${safeDealName}](${zohoLink}) | ${stage}         | ${amount}         | ${closeDate}      |

---
## :gear: IMPLEMENTATION & STRATEGY

* **Platform Deal:** ${platformDeal}
* **Website:** [:link: ${website}](${clickableWebsite}) 

${nextStepSection}`;

  try {
    const res = await axios.post('https://slack.com/api/canvases.edit', {
      canvas_id: canvasId,
      changes: [
        {
          operation: 'replace',
          document_content: {
            type: 'markdown',
            markdown: markdown
          }
        }
      ]
    }, {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      }
    });

    if (res.data.ok) {
      console.log(`Channel canvas ${canvasId} updated with "${dealName}"`);
    } else {
      console.error('Channel canvas update failed:', res.data.error, res.data);
    }
  } catch (err) {
    console.error('updateChannelCanvas error:', err.response?.data || err.message);
  }
}

async function notifyChannelWithCanvasLink(channelId, canvasId, opportunityData, token) {
  const company = opportunityData.Account_Name?.name || opportunityData.Account_Name || 'Company';
  const deal = opportunityData.Deal_Name?.name || opportunityData.Deal_Name || 'New Deal';
  const dealId = opportunityData.id || opportunityData.id || 'unknown';
  const zohoLink = `https://crm.zoho.com/crm/EntityInfo.do?module=Deals&id=${dealId}`;

  // --- SIMPLIFIED BLOCKS ---
  const blocks = [
      // 1. Header Block (NEW Opportunity Update)
      {
          type: "section",
          text: {
              type: "mrkdwn",
              text: `*💰 NEW Opportunity Update: ${deal}*`
          }
      },
      // 2. Link Section (View Full Opportunity in Zoho CRM)
      {
          type: "section",
          text: {
              type: "mrkdwn",
              text: `🔍 <${zohoLink}|View Full Opportunity in Zoho CRM>`
          }
      },
      // 3. Canvas Info Block (Note: Live data is in the Canvas tab.)
      {
          type: "context",
          elements: [
              { type: "mrkdwn", text: `*Note:* Live data is in the Canvas tab.` }
          ]
      }
      // Removed the divider and the section block containing all the fields.
  ];
  // --------------------------------------------------

  try {
      const res = await axios.post('https://slack.com/api/chat.postMessage', {
          channel: channelId,
          text: `${company} — ${deal} updated`,
          blocks: blocks, 
          icon_emoji: ':moneybag:' 
      }, {
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
      });

      if (!res.data.ok) {
          // Log the full Slack error response if the request was okay but the data wasn't
          console.error('Notification post failed (Slack API error):', res.data.error);
          return;
      }
      
      // LOG SUCCESS MESSAGE
      console.log(`Notification successfully posted to channel ${channelId}`);

  } catch (err) {
      // Log external network/Axios error
      console.error('Notification post failed (Network/Catch error):', err.message);
  }
}

module.exports = {
  getChannelIdByName,
  postOpportunityToCanvas
};