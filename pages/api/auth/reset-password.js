const bcrypt = require('bcryptjs')
const dbConnect = require('../../../lib/db')
const prisma = require('../../../lib/prisma')
const { verifyOTP } = require('../../../lib/otpStore')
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
    const { email: rawEmail, otp, newPassword } = req.body

    if (!rawEmail || !otp || !newPassword) {
      return res.status(400).json({ message: 'Email, 6-digit verification code, and new password are required' })
    }

    if (newPassword.length < 8) {
      return res.status(400).json({ message: 'New password must be at least 8 characters' })
    }

    const email = rawEmail.trim().toLowerCase()
    const submittedOtp = otp.toString().trim()

    const user = await prisma.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
    })

    if (!user) {
      return res.status(404).json({ message: 'No account found with this email address.' })
    }

    let isOtpValid = false
    let isExpired = false

    if (user.resetToken) {
      const activeCodes = user.resetToken.split(',').map(c => c.trim())
      if (activeCodes.includes(submittedOtp)) {
        if (user.resetTokenExpiry && new Date() > new Date(user.resetTokenExpiry)) {
          isExpired = true
        } else {
          isOtpValid = true
        }
      }
    }

    if (!isOtpValid && !isExpired) {
      const memoryCheck = verifyOTP(email, submittedOtp)
      if (memoryCheck.valid) {
        isOtpValid = true
      }
    }

    if (isExpired) {
      return res.status(400).json({ message: 'Reset code has expired. Please request a new code.' })
    }

    if (!isOtpValid) {
      return res.status(400).json({ message: 'Invalid 6-digit reset code. Please check your email and try again.' })
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10)
    await prisma.user.update({
      where: { id: user.id },
      data: {
        password: hashedPassword,
        resetToken: null,
        resetTokenExpiry: null,
      },
    })

    return res.status(200).json({
      success: true,
      message: 'Password reset successful. You can now sign in with your new password.',
    })
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to reset password.' })
  }
}
