// index.js
require('dotenv').config();
const { Client, GatewayIntentBits, Partials, Collection, PermissionsBitField, EmbedBuilder } = require('discord.js');
const fs = require('fs');
const path = require('path');

const TOKEN = process.env.DISCORD_TOKEN;
if (!TOKEN) {
  console.error('Missing DISCORD_TOKEN in .env');
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers
  ],
  partials: [Partials.Channel]
});

// simple JSON storage (for demo). Files: infractions.json, settings.json
const DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR);
const INFRA_PATH = path.join(DATA_DIR, 'infractions.json');
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');

const loadJson = (p, fallback) => {
  if (!fs.existsSync(p)) { fs.writeFileSync(p, JSON.stringify(fallback, null, 2)); return fallback; }
  try { return JSON.parse(fs.readFileSync(p)); } catch (e) { return fallback; }
};
const saveJson = (p, obj) => fs.writeFileSync(p, JSON.stringify(obj, null, 2));

let infractions = loadJson(INFRA_PATH, {});
let guildSettings = loadJson(SETTINGS_PATH, {}); // per-guild { guildId: { blacklist: [...], warnLimit: n, timeoutDurationMs: n } }

// defaults helper
const ensureGuildSettings = (guildId) => {
  if (!guildSettings[guildId]) {
    guildSettings[guildId] = {
      blacklist: ['cheat', 'exploit', 'pastebin.com', 'grabify'], // sample undesired words/links
      warnLimit: 2, // number of warns before timeout
      timeoutDurationMs: 10 * 60 * 1000 // 10 minutes
    };
    saveJson(SETTINGS_PATH, guildSettings);
  }
};

client.commands = new Collection();

// register simple command handlers for slash commands (we register commands separately)
const commands = {
  embed: {
    name: 'embed',
    description: 'Send an embed (title + description + color) to a channel',
    run: async (interaction) => {
      if (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageMessages)) {
        return interaction.reply({ content: 'You need Manage Messages permission to use this.', ephemeral: true });
      }
      const title = interaction.options.getString('title');
      const description = interaction.options.getString('description');
      const color = interaction.options.getString('color') || '#00BFFF';
      const channel = interaction.options.getChannel('channel') || interaction.channel;

      const embed = new EmbedBuilder()
        .setTitle(title || '')
        .setDescription(description || '')
        .setColor(color)
        .setTimestamp();

      await channel.send({ embeds: [embed] });
      await interaction.reply({ content: `Embed sent to ${channel}`, ephemeral: true });
    }
  },

  timeout: {
    name: 'timeout',
    description: 'Timeout a member for a duration (minutes)',
    run: async (interaction) => {
      if (!interaction.member.permissions.has(PermissionsBitField.Flags.ModerateMembers)) {
        return interaction.reply({ content: 'You need Moderate Members permission to timeout members.', ephemeral: true });
      }
      const user = interaction.options.getUser('user');
      const minutes = interaction.options.getInteger('minutes') || 10;
      const reason = interaction.options.getString('reason') || 'No reason provided';
      const member = interaction.guild.members.cache.get(user.id);
      if (!member) return interaction.reply({ content: 'Member not found.', ephemeral: true });
      try {
        await member.timeout(minutes * 60 * 1000, `By ${interaction.user.tag}: ${reason}`);
        await interaction.reply({ content: `Timed out ${user.tag} for ${minutes} minute(s).` });
      } catch (err) {
        console.error(err);
        await interaction.reply({ content: `Failed to timeout: ${err.message}`, ephemeral: true });
      }
    }
  },

  untimeout: {
    name: 'untimeout',
    description: 'Remove timeout from a member',
    run: async (interaction) => {
      if (!interaction.member.permissions.has(PermissionsBitField.Flags.ModerateMembers)) {
        return interaction.reply({ content: 'You need Moderate Members permission to untimeout members.', ephemeral: true });
      }
      const user = interaction.options.getUser('user');
      const member = interaction.guild.members.cache.get(user.id);
      if (!member) return interaction.reply({ content: 'Member not found.', ephemeral: true });
      try {
        await member.timeout(null, `Timeout removed by ${interaction.user.tag}`);
        await interaction.reply({ content: `Removed timeout from ${user.tag}.` });
      } catch (err) {
        console.error(err);
        await interaction.reply({ content: `Failed to remove timeout: ${err.message}`, ephemeral: true });
      }
    }
  },

  kick: {
    name: 'kick',
    description: 'Kick a member',
    run: async (interaction) => {
      if (!interaction.member.permissions.has(PermissionsBitField.Flags.KickMembers)) {
        return interaction.reply({ content: 'You need Kick Members permission.', ephemeral: true });
      }
      const user = interaction.options.getUser('user');
      const reason = interaction.options.getString('reason') || 'No reason provided';
      const member = interaction.guild.members.cache.get(user.id);
      if (!member) return interaction.reply({ content: 'Member not found', ephemeral: true });
      try {
        await member.kick(reason);
        await interaction.reply({ content: `Kicked ${user.tag}.` });
      } catch (err) {
        console.error(err);
        await interaction.reply({ content: `Failed: ${err.message}`, ephemeral: true });
      }
    }
  },

  ban: {
    name: 'ban',
    description: 'Ban a member',
    run: async (interaction) => {
      if (!interaction.member.permissions.has(PermissionsBitField.Flags.BanMembers)) {
        return interaction.reply({ content: 'You need Ban Members permission.', ephemeral: true });
      }
      const user = interaction.options.getUser('user');
      const days = interaction.options.getInteger('deleteDays') || 0;
      const reason = interaction.options.getString('reason') || 'No reason provided';
      try {
        await interaction.guild.members.ban(user.id, { days, reason: `${reason} (by ${interaction.user.tag})` });
        await interaction.reply({ content: `Banned ${user.tag}.` });
      } catch (err) {
        console.error(err);
        await interaction.reply({ content: `Failed: ${err.message}`, ephemeral: true });
      }
    }
  },

  purge: {
    name: 'purge',
    description: 'Bulk delete messages (max 100)',
    run: async (interaction) => {
      if (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageMessages)) {
        return interaction.reply({ content: 'You need Manage Messages permission.', ephemeral: true });
      }
      const amount = interaction.options.getInteger('amount');
      const channel = interaction.options.getChannel('channel') || interaction.channel;
      try {
        const msgs = await channel.bulkDelete(Math.min(amount, 100), true);
        await interaction.reply({ content: `Deleted ${msgs.size} messages.`, ephemeral: true });
      } catch (err) {
        console.error(err);
        await interaction.reply({ content: `Failed to bulk delete: ${err.message}`, ephemeral: true });
      }
    }
  },

  warn: {
    name: 'warn',
    description: 'Warn a member (stores infractions)',
    run: async (interaction) => {
      if (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageMessages)) {
        return interaction.reply({ content: 'You need Manage Messages permission.', ephemeral: true });
      }
      const user = interaction.options.getUser('user');
      const reason = interaction.options.getString('reason') || 'No reason provided';
      infractions[user.id] = infractions[user.id] || [];
      infractions[user.id].push({
        by: interaction.user.tag,
        reason,
        date: new Date().toISOString()
      });
      saveJson(INFRA_PATH, infractions);
      await interaction.reply({ content: `Warned ${user.tag}. They now have ${infractions[user.id].length} infractions.`, ephemeral: true });
    }
  },

  infractions: {
    name: 'infractions',
    description: 'View infractions for a user',
    run: async (interaction) => {
      if (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageMessages)) {
        return interaction.reply({ content: 'You need Manage Messages permission.', ephemeral: true });
      }
      const user = interaction.options.getUser('user');
      const list = infractions[user.id] || [];
      if (list.length === 0) return interaction.reply({ content: `${user.tag} has no infractions.`, ephemeral: true });
      const out = list.map((i, idx) => `${idx+1}. ${i.date} by ${i.by} — ${i.reason}`).join('\n');
      await interaction.reply({ content: `Infractions for ${user.tag}:\n${out}`, ephemeral: true });
    }
  }
};

// attach
for (const name in commands) client.commands.set(name, commands[name]);

// --- Auto-timeout on blacklisted words/links + warn escalation ---
client.on('messageCreate', async (message) => {
  if (message.author.bot || !message.guild) return;

  ensureGuildSettings(message.guild.id);
  const settings = guildSettings[message.guild.id];
  const lc = message.content.toLowerCase();
  // detect blacklist substrings
  const found = settings.blacklist.find(word => lc.includes(word));
  if (found) {
    // increment infractions warn counter for this guild-member
    const uid = message.author.id;
    infractions[uid] = infractions[uid] || [];
    infractions[uid].push({
      by: 'auto',
      reason: `Used blacklisted term "${found}"`,
      date: new Date().toISOString()
    });
    saveJson(INFRA_PATH, infractions);

    // delete offending message if able
    try { await message.delete(); } catch(_) {}

    // check warn count
    const warns = infractions[uid].length;
    if (warns > settings.warnLimit) {
      // apply timeout
      try {
        const member = await message.guild.members.fetch(uid);
        await member.timeout(settings.timeoutDurationMs, `Auto-timeout: exceeded warn limit (${warns})`);
        // send a DM if possible
        try { await member.send(`You were timed out in ${message.guild.name} for ${settings.timeoutDurationMs/60000} minute(s) — reason: blacklisted content.`); } catch(_) {}
        const log = `Auto-timed out ${message.author.tag} for ${settings.timeoutDurationMs/60000} minute(s) — exceeded warn limit.`;
        console.log(log);
        // Try to notify a moderation channel here if you want (not implemented)
      } catch (err) {
        console.error('Failed to timeout member:', err);
      }
    } else {
      // warn user in chat
      try {
        await message.channel.send({ content: `${message.author}, your message contained disallowed content and was removed. This is warning ${warns}/${settings.warnLimit}.` });
      } catch(_) {}
    }
  }
});

// interaction handling (slash commands)
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  const cmd = client.commands.get(interaction.commandName);
  if (!cmd) return interaction.reply({ content: 'Unknown command', ephemeral: true });
  try {
    await cmd.run(interaction);
  } catch (err) {
    console.error(err);
    if (!interaction.replied) await interaction.reply({ content: 'Error while executing command', ephemeral: true });
  }
});

client.once('ready', async () => {
  console.log(`Cryo Guard is online as ${client.user.tag}`);
});

client.login(TOKEN);
