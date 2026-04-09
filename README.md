<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://github.com/user-attachments/assets/0aa67016-6eaf-458a-adb2-6e31a0763ed6" />
</div>

# Edutech - Grok AI Powered Learning Platform

Modern edutech platform with Node.js backend, MongoDB, and vanilla JS frontend. Features Grok AI for auto-generating course modules.

## Run Locally

**Prerequisites:** Node.js

1. Install dependencies:
   `npm install`
2. Set the `GROK_API_KEY` in [.env](.env) to your xAI Grok API key (from https://console.x.ai)
3. Add other env vars if needed (MONGODB_URI, JWT_SECRET, Zoom for tuitions)
4. Run the app:
   `npm start` or `npm run dev`

## Features
- User auth (student/teacher)
- Course creation with Grok AI module generation
- Enrollments, progress tracking, wishlist
- Teacher dashboard, live Zoom tuitions
- Responsive frontend

AI Studio link (legacy): https://ai.studio/apps/25b06b50-cd89-49e3-9815-52d06203ab4f
