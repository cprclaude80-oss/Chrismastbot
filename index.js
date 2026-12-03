const {
  Client, GatewayIntentBits, Events, SlashCommandBuilder, EmbedBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits, MessageFlags
} = require("discord.js");
const http = require("http");
const fs = require("fs");

const TOKEN = process.env.TOKEN;
const STAFF_ROLE_ID = process.env.STAFF_ROLE_ID || "PUT_STAFF_ROLE_ID";

const ROLE_NAME = "Santa's Children";
const NEEDED = 250;
const WINNERS = 3;
const EVENT_TIME = 5 * 60 * 60 * 1000;
const TIMEZONE = "America/Toronto";

// for render lol
http.createServer((req, res) => res.end("bot is online")).listen(process.env.PORT || 3000);

let db = {};
if (fs.existsSync("data.json")) db = JSON.parse(fs.readFileSync("data.json", "utf8"));

function save() {
  fs.writeFileSync("data.json", JSON.stringify(db));
}

function today() {
  return new Date().toLocaleDateString("en-CA", { timeZone: TIMEZONE });
}

function getGuild(id) {
  if (!db[id]) db[id] = { day: today(), users: {}, event: null, winners: [], panel: null, panelDay: null, lastEvent: null };
  const g = db[id];
  // new day = messages go back to 0 (coins stay)
  if (g.day !== today()) {
    g.day = today();
    for (const u of Object.values(g.users)) u.msg = 0;
  }
  return g;
}

function getUser(g, id) {
  if (!g.users[id]) g.users[id] = { msg: 0, coin: 0 };
  return g.users[id];
}

function panelMessage() {
  const embed = new EmbedBuilder()
    .setColor(0xc0392b)
    .setTitle("Christmas Gift")
    .setDescription(
      `Send **${NEEDED} messages** today to get **1 coin**\n\n` +
      `When the staff starts the event, click **Join** (costs 1 coin). It lasts **5 hours**.\n` +
      `At the end, **${WINNERS} players** are picked and get the **${ROLE_NAME}** role\n\n` +
      `Winners: open a ticket to claim your gift XD`
    );
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("mycoins").setLabel("My progress").setStyle(ButtonStyle.Success)
  );
  return { embeds: [embed], components: [row] };
}

function joinRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("join").setLabel("Join (1 coin)").setStyle(ButtonStyle.Danger)
  );
}

async function getRole(guild) {
  let role = guild.roles.cache.find(r => r.name === ROLE_NAME);
  if (!role) {
    role = await guild.roles.create({ name: ROLE_NAME, permissions: [PermissionFlagsBits.EmbedLinks] });
  }
  return role;
}

async function endEvent(guild) {
  const g = getGuild(guild.id);
  if (!g.event) return;
  const channelId = g.event.channel;
  const list = [...(g.event.players || [])];
  g.event = null;

  // shuffle
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }

  save();

  const channel = await guild.channels.fetch(channelId).catch(() => null);

  let role;
  try {
    role = await getRole(guild);
  } catch (e) {
    console.log(e);
  }

  // remove role from old winners
  if (role) {
    for (const id of g.winners) {
      const m = await guild.members.fetch(id).catch(() => null);
      if (m) await m.roles.remove(role).catch(console.log);
    }
  }

  const winners = [];
  let failed = false;
  for (const id of list) {
    if (winners.length >= WINNERS) break;
    const m = await guild.members.fetch(id).catch(() => null);
    if (!m) continue;
    winners.push(id);
    if (!role) failed = true;
    else await m.roles.add(role).catch(() => { failed = true; });
  }

  g.winners = winners;
  save();
  if (!channel) return;

  if (winners.length === 0) {
    return channel.send("The event is over, but nobody joined lol. See you next time!").catch(console.log);
  }

  let text = `**The event is over!**\n\nCongrats ${winners.map(id => `<@${id}>`).join(", ")}, you are now **${ROLE_NAME}**!\nOpen a ticket to claim your gift XD`;
  if (failed) text += "\n\n(Staff: I couldn't give the role to everyone, please check my permissions)";
  await channel.send(text).catch(console.log);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages] });

const commands = [
  new SlashCommandBuilder().setName("panelchristmas").setDescription("Send the daily Christmas panel here"),
  new SlashCommandBuilder().setName("events").setDescription("Christmas event")
    .addSubcommand(s => s.setName("start").setDescription("Start the 5 hours event"))
    .addSubcommand(s => s.setName("stop").setDescription("End the event now and pick the winners"))
].map(c => c.toJSON());

async function check() {
  for (const guild of client.guilds.cache.values()) {
    const g = getGuild(guild.id);

    if (g.event && Date.now() >= g.event.end) await endEvent(guild);

    // daily panel
    if (g.panel && g.panelDay !== today()) {
      const channel = await guild.channels.fetch(g.panel).catch(() => null);
      if (channel) {
        const ok = await channel.send(panelMessage()).catch(console.log);
        if (ok) g.panelDay = today();
      }
    }
  }
  save();
}

client.once(Events.ClientReady, async () => {
  for (const guild of client.guilds.cache.values()) {
    await guild.commands.set(commands).catch(console.log);
  }
  console.log(`Logged in as ${client.user.tag}`);
  await check();
  setInterval(() => check().catch(console.log), 60 * 1000);
});

client.on(Events.GuildCreate, guild => guild.commands.set(commands).catch(console.log));

const cooldown = new Map();

client.on(Events.MessageCreate, message => {
  if (!message.guild || message.author.bot) return;

  // anti spam XD 1 message every 3 sec
  const key = message.guild.id + message.author.id;
  if (Date.now() - (cooldown.get(key) || 0) < 3000) return;
  cooldown.set(key, Date.now());

  const g = getGuild(message.guild.id);
  const u = getUser(g, message.author.id);
  if (u.coin >= 1) return;

  u.msg++;
  if (u.msg >= NEEDED) {
    u.coin = 1;
    u.msg = 0;
    // DM so only this person can see it
    message.author.send(`yo you got **1 coin** in **${message.guild.name}** XD use it to join the Christmas event`)
      .catch(() => {}); // dms closed, they can still check with My progress
  }
  // save evrything
  save();
});

client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.guild) return;
  const g = getGuild(interaction.guild.id);
  const hidden = content => interaction.reply({ content, flags: MessageFlags.Ephemeral });

  try {
    if (interaction.isButton() && interaction.customId === "mycoins") {
      const u = getUser(g, interaction.user.id);
      if (g.event && g.event.players.includes(interaction.user.id)) return await hidden("You already joined the event, good luck lol");
      if (u.coin >= 1) return await hidden("You have 1 coin, use it to join the event XD");
      return await hidden(`${u.msg}/${NEEDED} messages today`);
    }

    if (interaction.isButton() && interaction.customId === "join") {
      if (!g.event || Date.now() >= g.event.end) return await hidden("There is no event running right now.");
      if (g.event.players.includes(interaction.user.id)) return await hidden("You already joined lol");
      const u = getUser(g, interaction.user.id);
      if (u.coin < 1) return await hidden(`You need 1 coin to join. Progress: ${u.msg}/${NEEDED} messages`);
      u.coin--;
      g.event.players.push(interaction.user.id);
      save();
      return await hidden("You spent 1 coin and joined the event, good luck XD");
    }

    if (!interaction.isChatInputCommand()) return;

    if (!interaction.member.roles.cache.has(STAFF_ROLE_ID)) {
      return await hidden("Only staff can use this lol");
    }

    if (interaction.commandName === "panelchristmas") {
      await interaction.channel.send(panelMessage());
      g.panel = interaction.channelId;
      g.panelDay = today();
      save();
      return await hidden("Panel sent. A new one will be posted here every day.");
    }

    if (interaction.commandName === "events") {
      const sub = interaction.options.getSubcommand();

      if (sub === "start") {
        if (g.event) return await hidden("An event is already running.");
        if (g.lastEvent === today()) return await hidden("There was already an event today, come back tomorrow.");

        const end = Date.now() + EVENT_TIME;
        g.event = { end, channel: interaction.channelId, players: [] };
        g.lastEvent = today();
        save();
        return await interaction.reply({
          content: `**The Christmas event has started!**\nClick the button to join (1 coin). It ends <t:${Math.floor(end / 1000)}:R>`,
          components: [joinRow()]
        });
      }

      if (sub === "stop") {
        if (!g.event) return await hidden("No event running.");
        await hidden("Ending the event...");
        await endEvent(interaction.guild);
      }
    }
  } catch (e) {
    console.log(e);
  }
});

client.login(TOKEN);
