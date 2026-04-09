import express from 'express';
import { MongoClient, ObjectId } from 'mongodb';
import dotenv from 'dotenv';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const port = 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'edutech_secret_key_123';

app.use(cors());
app.use(express.json());
app.use(express.static('public'));

// Config Endpoint
app.get('/api/config', (req, res) => {
  const config = {
    GROK_API_KEY: process.env.GROK_API_KEY || '',
    HAS_GROK: !!process.env.GROK_API_KEY,
    MONGODB_CONNECTED: !!db
  };
  console.log('🔑 Config:', { hasGrok: !!config.GROK_API_KEY, mongodb: !!db });
  res.json(config);
});


// Request Logger
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} - ${req.method} ${req.url}`);
  next();
});

const mongoUri = process.env.MONGODB_URI;
let db;

async function connectToMongo() {
  if (!mongoUri) {
    console.log('No MONGODB_URI env var');
    return;
  }
  try {
    const client = new MongoClient(mongoUri, { serverSelectionTimeoutMS: 5000 });
    await client.connect();
    db = client.db('Edutech');
    console.log('✅ Connected to MongoDB (Edutech)');
  } catch (err) {
    console.error('❌ MongoDB connection failed:', err.message);
    db = null;
  }
}

const initialCourses = [];

// Auth Routes - Store to DB on register, match from DB on login
app.post('/api/auth/signup', async (req, res) => {
  const { name, email, password, role } = req.body;
  
  if (db) {
    try {
      const users = db.collection('users');
      const existingUser = await users.findOne({ email });
      if (existingUser) return res.status(400).json({ error: 'User already exists' });
      
      const hashedPassword = await bcrypt.hash(password, 10);
      const result = await users.insertOne({ 
        name, 
        email, 
        password: hashedPassword, 
        role: role || 'student',
        createdAt: new Date() 
      });
      
      const token = jwt.sign({ id: result.insertedId, role }, JWT_SECRET, { expiresIn: '24h' });
      res.status(201).json({ token, user: { id: result.insertedId, name, email, role } });
    } catch (err) {
      res.status(500).json({ error: 'Database error' });
    }
  } else {
    res.status(503).json({ error: 'Database unavailable' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;
  
  if (db) {
    try {
      const users = db.collection('users');
      const user = await users.findOne({ email });
      if (!user) return res.status(401).json({ error: 'Invalid credentials' });
      
      const isMatch = await bcrypt.compare(password, user.password);
      if (!isMatch) return res.status(401).json({ error: 'Invalid credentials' });
      
      const token = jwt.sign({ id: user._id, role: user.role }, JWT_SECRET, { expiresIn: '24h' });
      res.json({ token, user: { id: user._id, name: user.name, email: user.email, role: user.role } });
    } catch (err) {
      res.status(500).json({ error: 'Database error' });
    }
  } else {
    res.status(503).json({ error: 'Database unavailable' });
  }
});

app.put('/api/auth/profile/:id', async (req, res) => {
  const { id } = req.params;
  const { name, email, password } = req.body || {};

  if (!id) return res.status(400).json({ error: 'User id is required' });
  if (!name || !email) return res.status(400).json({ error: 'Name and email are required' });
  if (!db) return res.status(503).json({ error: 'Database unavailable' });

  try {
    const users = db.collection('users');
    const userId = String(id).length === 24 ? new ObjectId(String(id)) : String(id);
    const existingUser = await users.findOne({ _id: userId });
    if (!existingUser) return res.status(404).json({ error: 'User not found' });

    const normalizedEmail = String(email).trim().toLowerCase();
    if (normalizedEmail !== String(existingUser.email || '').toLowerCase()) {
      const emailTaken = await users.findOne({ email: normalizedEmail, _id: { $ne: userId } });
      if (emailTaken) return res.status(400).json({ error: 'Email already in use' });
    }

    const updateDoc = {
      name: String(name).trim(),
      email: normalizedEmail,
      updatedAt: new Date()
    };

    const nextPassword = String(password || '').trim();
    if (nextPassword) {
      updateDoc.password = await bcrypt.hash(nextPassword, 10);
    }

    await users.updateOne(
      { _id: userId },
      { $set: updateDoc }
    );

    const updated = await users.findOne({ _id: userId });
    res.json({
      message: 'Profile updated successfully',
      user: {
        id: updated._id,
        name: updated.name,
        email: updated.email,
        role: updated.role
      }
    });
  } catch (err) {
    console.error('Profile update error:', err);
    res.status(500).json({ error: 'Database error' });
  }
});

// Dashboard Data Routes
app.get('/api/users', async (req, res) => {
  if (db) {
    try {
      const users = await db.collection('users').find({}, { projection: { password: 0 } }).toArray();
      res.json(users);
    } catch (err) {
      res.status(500).json({ error: 'Database error' });
    }
  } else {
    res.status(503).json({ error: 'Database unavailable' });
  }
});

app.get('/api/dashboard/stats', async (req, res) => {
  if (db) {
    try {
      const coursesCount = await db.collection('courses').countDocuments();
      const studentsCount = await db.collection('users').countDocuments({ role: 'student' });
      
      res.json({
        courses: coursesCount,
        students: studentsCount,
        avgScore: 0,
        pendingGrades: 0
      });
    } catch (err) {
      res.status(500).json({ error: 'Database error' });
    }
  } else {
    res.json({ courses: 0, students: 0, avgScore: 0, pendingGrades: 0 });
  }
});

app.get('/api/courses', async (req, res) => {
  if (db) {
    try {
      const dbCourses = await db.collection('courses').find({}).toArray();
      const combined = [...initialCourses];
      for (const dbc of dbCourses) {
        combined.push({
          ...dbc,
          id: String(dbc.id || dbc._id)
        });
      }
      res.json(combined);
    } catch (err) {
      res.status(500).json({ error: 'Database error' });
    }
  } else {
    res.json(initialCourses);
  }
});

app.post('/api/courses', async (req, res) => {
  if (db) {
    try {
      const newCourse = {
        ...req.body,
        createdAt: new Date()
      };
      const result = await db.collection('courses').insertOne(newCourse);
      res.status(201).json({ ...newCourse, _id: result.insertedId, id: String(result.insertedId) });
    } catch (err) {
      console.error('Error creating course:', err);
      res.status(500).json({ message: 'Error creating course' });
    }
  } else {
    res.status(503).json({ error: 'Database unavailable' });
  }
});

// Enrollment & Progress Tracking
app.post('/api/enroll', async (req, res) => {
  const { userId, courseId } = req.body;
  if (db) {
    try {
      const uId = userId.length === 24 ? new ObjectId(userId) : userId;
      const cId = courseId.length === 24 ? new ObjectId(courseId) : courseId;

      const enrollment = {
        userId: uId,
        courseId: cId,
        progress: 0,
        lastAccessed: new Date(),
        completedModules: [],
        enrolledAt: new Date()
      };
      
      const existing = await db.collection('enrollments').findOne({ 
        userId: uId, 
        courseId: cId 
      });
      
      if (existing) return res.status(400).json({ message: 'Already enrolled' });
      
      await db.collection('enrollments').insertOne(enrollment);
      res.status(201).json({ message: 'Enrolled successfully' });
    } catch (err) {
      console.error('Enrollment error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  } else {
    res.status(503).json({ error: 'Database unavailable' });
  }
});

app.get('/api/student/courses/:userId', async (req, res) => {
  const { userId } = req.params;
  if (db) {
    try {
      const uId = userId.length === 24 ? new ObjectId(userId) : userId;
      const enrollments = await db.collection('enrollments').find({ userId: uId }).toArray();
      const courseIds = enrollments.map(e => e.courseId);
      
      const dbCourses = await db.collection('courses').find({ 
        $or: [
          { _id: { $in: courseIds.filter(id => id instanceof ObjectId || (typeof id === 'string' && id.length === 24)).map(id => typeof id === 'string' ? new ObjectId(id) : id) } },
          { id: { $in: courseIds.filter(id => !isNaN(Number(id))).map(id => Number(id)) } },
          { id: { $in: courseIds.map(id => String(id)) } }
        ]
      }).toArray();
      
      const fallbackCourses = initialCourses.filter(ic => courseIds.some(cid => String(cid) === String(ic.id)));
      for (const fc of fallbackCourses) {
        if (!dbCourses.some(c => String(c.id || c._id) === String(fc.id))) {
          dbCourses.push(fc);
        }
      }
      const courses = dbCourses;
      
      const result = enrollments.map(e => {
        const course = courses.find(c => String(c._id || c.id) === String(e.courseId));
        return {
          ...course,
          progress: e.progress,
          lastAccessed: e.lastAccessed,
          completedModules: e.completedModules
        };
      });
      
      res.json(result);
    } catch (err) {
      console.error('Fetch enrolled courses error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  } else {
    res.status(503).json({ error: 'Database unavailable' });
  }
});

app.post('/api/student/progress', async (req, res) => {
  const { userId, courseId, moduleIndex } = req.body;
  if (db) {
    try {
      const uId = userId.length === 24 ? new ObjectId(userId) : userId;
      const cId = courseId.length === 24 ? new ObjectId(courseId) : courseId;

      const enrollment = await db.collection('enrollments').findOne({ 
        userId: uId, 
        courseId: cId 
      });
      
      if (!enrollment) return res.status(404).json({ message: 'Enrollment not found' });
      
      const course = await db.collection('courses').findOne({ 
        $or: [
          { _id: cId instanceof ObjectId ? cId : null }, 
          { id: typeof cId === 'number' ? cId : parseInt(cId) }
        ].filter(q => q._id !== null || !isNaN(q.id))
      });
      
      if (!course) return res.status(404).json({ message: 'Course not found' });
      
      let completedModules = enrollment.completedModules || [];
      if (!completedModules.includes(moduleIndex)) {
        completedModules.push(moduleIndex);
      }
      
      const progress = Math.round((completedModules.length / course.content.length) * 100);
      
      await db.collection('enrollments').updateOne(
        { _id: enrollment._id },
        { $set: { progress, completedModules, lastAccessed: new Date() } }
      );
      
      res.json({ progress, completedModules });
    } catch (err) {
      console.error('Update progress error:', err);
      res.status(500).json({ error: 'Database error' });
    }
  } else {
    res.status(503).json({ error: 'Database unavailable' });
  }
});

// Wishlist Routes
app.post('/api/wishlist', async (req, res) => {
  const { userId, courseId } = req.body;
  if (db) {
    try {
      const uId = userId.length === 24 ? new ObjectId(userId) : userId;
      const cId = courseId.length === 24 ? new ObjectId(courseId) : courseId;

      const existing = await db.collection('wishlist').findOne({ userId: uId, courseId: cId });
      if (existing) {
        await db.collection('wishlist').deleteOne({ userId: uId, courseId: cId });
        return res.json({ message: 'Removed from wishlist', added: false });
      }

      await db.collection('wishlist').insertOne({ userId: uId, courseId: cId, createdAt: new Date() });
      res.json({ message: 'Added to wishlist', added: true });
    } catch (err) {
      res.status(500).json({ error: 'Database error' });
    }
  } else {
    res.status(503).json({ error: 'Database unavailable' });
  }
});

app.get('/api/wishlist/:userId', async (req, res) => {
  const { userId } = req.params;
  if (db) {
    try {
      const uId = userId.length === 24 ? new ObjectId(userId) : userId;
      const wishlist = await db.collection('wishlist').find({ userId: uId }).toArray();
      const courseIds = wishlist.map(w => w.courseId);

      const dbCourses = await db.collection('courses').find({
        $or: [
          { _id: { $in: courseIds.filter(id => id instanceof ObjectId || (typeof id === 'string' && id.length === 24)).map(id => typeof id === 'string' ? new ObjectId(id) : id) } },
          { id: { $in: courseIds.filter(id => !isNaN(Number(id))).map(id => Number(id)) } },
          { id: { $in: courseIds.map(id => String(id)) } }
        ]
      }).toArray();

      const fallbackCourses = initialCourses.filter(ic => courseIds.some(cid => String(cid) === String(ic.id)));
      for (const fc of fallbackCourses) {
        if (!dbCourses.some(c => String(c.id || c._id) === String(fc.id))) {
          dbCourses.push(fc);
        }
      }
      const courses = dbCourses;

      res.json(courses);
    } catch (err) {
      res.status(500).json({ error: 'Database error' });
    }
  } else {
    res.status(503).json({ error: 'Database unavailable' });
  }
});

// Personal Tuition & Zoom API Routes

async function getZoomToken() {
  const cleanEnv = (value) => String(value || '').trim().replace(/^"|"$/g, '').replace(/^'|'$/g, '');
  const accountId = cleanEnv(process.env.ZOOM_ACCOUNT_ID);
  const clientId = cleanEnv(process.env.ZOOM_CLIENT_ID);
  const clientSecret = cleanEnv(process.env.ZOOM_CLIENT_SECRET);
  const missing = [];
  if (!accountId) missing.push('ZOOM_ACCOUNT_ID');
  if (!clientId) missing.push('ZOOM_CLIENT_ID');
  if (!clientSecret) missing.push('ZOOM_CLIENT_SECRET');
  if (missing.length > 0) {
    throw new Error(`Missing Zoom credentials: ${missing.join(', ')}`);
  }

  const token = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  try {
    const qs = new URLSearchParams({
      grant_type: 'account_credentials',
      account_id: accountId
    }).toString();
    const res = await fetch(`https://zoom.us/oauth/token?${qs}`, {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${token}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      }
    });
    const raw = await res.text();
    let data = {};
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {
      data = { message: raw || 'Unknown response from Zoom' };
    }
    if (!res.ok) {
      const zoomMsg = data?.reason || data?.message || JSON.stringify(data);
      const hint = res.status === 400
        ? ' Ensure Zoom app type is "Server-to-Server OAuth" and Account ID / Client ID / Client Secret are from that same app.'
        : '';
      throw new Error(`Zoom token request failed (${res.status}): ${zoomMsg}.${hint}`);
    }
    if (!data?.access_token) {
      throw new Error('Zoom token response did not include access_token.');
    }
    console.log('Granted Zoom API Scopes:', data.scope || 'N/A');
    return data.access_token;
  } catch (err) {
    console.error('Error fetching Zoom token:', err.message || err);
    throw err;
  }
}

async function createZoomMeeting({ topic, type = 1, startTimeISO = null }) {
  const token = await getZoomToken();

  const zoomUserId = process.env.ZOOM_USER_ID || 'me';
  const payload = {
    topic,
    type,
    settings: {
      host_video: true,
      participant_video: true,
      join_before_host: true
    }
  };

  if (type === 2 && startTimeISO) {
    payload.start_time = startTimeISO;
    payload.timezone = 'UTC';
  }

  const meetingRes = await fetch(`https://api.zoom.us/v2/users/${encodeURIComponent(zoomUserId)}/meetings`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });

  if (!meetingRes.ok) {
    const errText = await meetingRes.text();
    throw new Error(`Zoom meeting creation failed (${meetingRes.status}): ${errText}`);
  }

  const meetingData = await meetingRes.json();
  return {
    meetingId: meetingData.id,
    zoomLink: meetingData.join_url,
    startUrl: meetingData.start_url
  };
}

app.post('/api/tuition/request', async (req, res) => {
  const { studentName, teacherName, topic } = req.body;
  if (!db) return res.status(503).json({ error: 'Database unavailable' });
  try {
    const tuition = {
      studentName,
      teacherName,
      topic,
      status: 'Pending',
      zoomLink: null,
      startUrl: null,
      createdAt: new Date()
    };
    const result = await db.collection('tuitions').insertOne(tuition);
    res.status(201).json({ message: 'Requested successfully', _id: result.insertedId });
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

app.get('/api/tuition/teacher/:name', async (req, res) => {
  if (!db) return res.status(503).json({ error: 'Database unavailable' });
  try {
    const tuitions = await db.collection('tuitions').find({ teacherName: req.params.name }).sort({createdAt: -1}).toArray();
    res.json(tuitions);
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

app.get('/api/tuition/student/:name', async (req, res) => {
  if (!db) return res.status(503).json({ error: 'Database unavailable' });
  try {
    const tuitions = await db.collection('tuitions').find({ studentName: req.params.name }).sort({createdAt: -1}).toArray();
    res.json(tuitions);
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

app.post('/api/tuition/approve/:id', async (req, res) => {
  if (!db) return res.status(503).json({ error: 'Database unavailable' });
  try {
    const tuitionId = new ObjectId(req.params.id);
    const tuition = await db.collection('tuitions').findOne({ _id: tuitionId });
    if (!tuition) return res.status(404).json({ message: 'Not found' });

    const zoomMeeting = await createZoomMeeting({
      topic: `Personal Tuition: ${tuition.topic}`,
      type: 1
    });
    
    await db.collection('tuitions').updateOne(
      { _id: tuitionId },
      {
        $set: {
          status: 'Approved',
          zoomLink: zoomMeeting.zoomLink,
          startUrl: zoomMeeting.startUrl,
          zoomMeetingId: zoomMeeting.meetingId
        }
      }
    );
    
    res.json({
      message: 'Approved successfully',
      zoomLink: zoomMeeting.zoomLink,
      startUrl: zoomMeeting.startUrl
    });
  } catch (err) {
    console.error('Approve tuition error:', err);
    res.status(502).json({ error: err.message || 'Failed to create Zoom meeting' });
  }
});

app.post('/api/tuition/schedule', async (req, res) => {
  if (!db) return res.status(503).json({ error: 'Database unavailable' });
  const { teacherName, topic, courseId, scheduledTime } = req.body;
  try {
    // Ensure we parse the scheduled time properly without milliseconds (Zoom API strictness)
    const startTimeISO = new Date(scheduledTime).toISOString().replace(/\.\d{3}/, '');
    const zoomMeeting = await createZoomMeeting({
      topic: `Live Class: ${topic}`,
      type: 2,
      startTimeISO
    });
    
    const tuition = {
      type: 'CourseBroadcast',
      studentName: 'Broadcasting',
      teacherName,
      topic,
      courseId,
      scheduledTime: startTimeISO,
      status: 'Scheduled',
      zoomLink: zoomMeeting.zoomLink,
      startUrl: zoomMeeting.startUrl,
      zoomMeetingId: zoomMeeting.meetingId,
      createdAt: new Date()
    };
    await db.collection('tuitions').insertOne(tuition);
    
    res.json({
      message: 'Scheduled successfully',
      zoomLink: zoomMeeting.zoomLink,
      startUrl: zoomMeeting.startUrl
    });
  } catch (err) {
    console.error('Schedule tuition error:', err);
    res.status(502).json({ error: err.message || 'Failed to create Zoom meeting' });
  }
});

app.get('/api/tuition/broadcasts', async (req, res) => {
  if (!db) return res.status(503).json({ error: 'Database unavailable' });
  try {
    const broadcasts = await db.collection('tuitions').find({ type: 'CourseBroadcast' }).sort({scheduledTime: 1}).toArray();
    res.json(broadcasts);
  } catch (err) {
    res.status(500).json({ error: 'Database error' });
  }
});

// Serve the frontend
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(port, '0.0.0.0', () => {
  console.log(`Server running at http://localhost:${port}`);
  connectToMongo();
});
