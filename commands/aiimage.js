const axios = require('axios');
const { cmd } = require('../inconnuboy');

// Free image generation through AI Horde's volunteer GPU network.
// This avoids the old Pollinations image endpoint, which can return a
// placeholder/non-requested image when used without current authentication.
const HORDE_API = 'https://stablehorde.net/api/v2';
const ANONYMOUS_HORDE_KEY = '0000000000';

async function generateHorde(prompt) {
  const create = await axios.post(`${HORDE_API}/generate/async`, {
    prompt,
    params: {
      width: 512,
      height: 512,
      steps: 6,
      n: 1,
      sampler_name: 'k_euler_a'
    },
    nsfw: false,
    censor_nsfw: true,
    shared: false,
    r2: true
  }, {
    timeout: 15000,
    headers: {
      'Content-Type': 'application/json',
      apikey: ANONYMOUS_HORDE_KEY,
      'Client-Agent': 'SIGMA-MD:2.0:aiimage'
    }
  });

  const id = create.data?.id;
  if (!id) throw new Error('AI Horde did not return a generation id.');

  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 2500));
    const status = await axios.get(`${HORDE_API}/generate/status/${id}`, {
      timeout: 15000,
      headers: {
        apikey: ANONYMOUS_HORDE_KEY,
        'Client-Agent': 'SIGMA-MD:2.0:aiimage'
      }
    });

    if (status.data?.faulted) throw new Error('AI Horde generation failed.');
    if (status.data?.done) {
      const imageUrl = status.data?.generations?.[0]?.img;
      if (!imageUrl) throw new Error('AI Horde finished without an image.');

      const image = await axios.get(imageUrl, {
        responseType: 'arraybuffer',
        timeout: 30000,
        maxContentLength: 15 * 1024 * 1024,
        maxBodyLength: 15 * 1024 * 1024,
        headers: { 'User-Agent': 'SIGMA-MD/2.0' }
      });

      const contentType = String(image.headers?.['content-type'] || '');
      if (!contentType.startsWith('image/')) throw new Error('Generated result is not an image.');
      return Buffer.from(image.data);
    }
  }

  throw new Error('AI Horde generation timed out.');
}

async function generateAIImage(conn, from, msg, args, q) {
  const prompt = String(q || args.join(' ') || '').trim();
  if (!prompt) {
    await conn.sendMessage(from, {
      text: '🎨 *AI IMAGE*\n\nUse:\n.aiimage your prompt here\n\nExample:\n.aiimage a realistic lion standing on a mountain at sunset'
    }, { quoted: msg });
    return;
  }

  // Keep exactly one simple progress message.
  await conn.sendMessage(from, {
    text: '*Generating your AI image🍿✅*'
  }).catch(() => {});

  const generationPrompt = `${prompt}, high quality, detailed, realistic lighting, sharp image`;

  try {
    const imageBuffer = await generateHorde(generationPrompt);

    // The command text is not placed in the caption. Only the requested footer
    // appears under the generated image. Quote the user's command so the image
    // is clearly a reply to the prompt.
    await conn.sendMessage(from, {
      image: imageBuffer,
      caption: '*Powered by Sigma-TechX*'
    }, { quoted: msg });
  } catch (_) {
    await conn.sendMessage(from, {
      text: '❌ Image generation failed. Please try again.'
    }).catch(() => {});
  }
}

cmd({
  pattern: 'aiimage',
  desc: 'Generate an AI image from a text prompt.',
  category: 'download',
  react: '🎨',
  filename: __filename
}, async (conn, mek, m, ctx) => {
  return generateAIImage(conn, m, mek, ctx?.args || [], ctx?.q || '');
});

module.exports = { generateAIImage, AIIMAGE_COMMANDS: ['aiimage'], AIIMAGE_HANDLERS: { aiimage: generateAIImage } };
