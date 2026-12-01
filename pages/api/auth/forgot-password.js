const dbConnect = require('../../../lib/db')
const prisma = require('../../../lib/prisma')
const { saveOTP } = require('../../../lib/otpStore')
const { sendVerificationEmail } = require('../../../lib/mailer')
const cors = require('cors')

function runMiddleware(req, res, fn) {
  return new Promise((resolve, reject) => {
    fn(req, res, (result) => {
      if (result instanceof Error) return reject(result)
      return resolve(result)
    })
  })
}

const corsMiddleware = cors({ methods: ['POST', 'GET', 'OPTIONS'] })

export default async function handler(req, res) {
  await runMiddleware(req, res, corsMiddleware)

  if (req.method === 'OPTIONS') {
    return res.status(200).end()
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ message: 'Method not allowed' })
  }

  try {
    await dbConnect()
    const { email: rawIdentifier } = req.body

    if (!rawIdentifier || !rawIdentifier.trim()) {
      return res.status(400).json({ message: 'Email address or username is required' })
    }

    const identifier = rawIdentifier.trim().replace(/^@/, '')
    const lowerIdentifier = identifier.toLowerCase()

    const existingUser = await prisma.user.findFirst({
      where: {
        OR: [
          { email: { equals: lowerIdentifier, mode: 'insensitive' } },
          { username: { equals: lowerIdentifier, mode: 'insensitive' } },
        ],
      },
    })

    if (!existingUser || (!existingUser.password && !existingUser.googleId && !existingUser.isVerified)) {
      return res.status(404).json({ message: 'No active account found with this email or username.' })
    }

    const targetEmail = existingUser.email.trim().toLowerCase()
    const otpCode = Math.floor(100000 + Math.random() * 900000).toString()
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000)

    let validCodes = [otpCode]
    if (existingUser.resetToken) {
      const prevCodes = existingUser.resetToken.split(',').map(c => c.trim())
      prevCodes.forEach(c => {
        if (/^\d{6}$/.test(c) && !validCodes.includes(c)) {
          validCodes.push(c)
        }
      })
      validCodes = validCodes.slice(0, 2)
    }

    await prisma.user.update({
      where: { id: existingUser.id },
      data: {
        resetToken: validCodes.join(','),
        resetTokenExpiry: expiresAt,
      },
    })

    saveOTP(targetEmail, '', otpCode)
    const mailResult = await sendVerificationEmail(targetEmail, otpCode)
    if (mailResult && mailResult.error) {
      return res.status(500).json({
        message: 'Could not send password reset email. Please try again shortly.',
      })
    }

    return res.status(200).json({
      success: true,
      email: targetEmail,
      message: `Password reset code sent to ${targetEmail}`,
    })
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to send password reset code.' })
  }
}
