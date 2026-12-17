import { Router } from 'express';
import * as jobController from '../controllers/jobController';
import * as preferencesController from '../controllers/preferencesController';
import * as resumeController from '../controllers/resumeController';
import { authenticate, authorizeOwner } from '../middleware/authMiddleware';

const router = Router();

router.get('/health', jobController.getHealth);
router.get('/ready', jobController.getReady);
router.get('/status', authenticate, jobController.getAgentStatus);
router.get('/jobs/:user_id', authenticate, authorizeOwner, jobController.getJobs);
router.post('/jobs/:job_id/tailor', authenticate, jobController.tailorResume);
router.post('/jobs/:job_id/resume.pdf', authenticate, jobController.downloadTailoredPdf);
router.get('/searches/latest', authenticate, jobController.getLatestSearch);
router.get('/searches/:run_id', authenticate, jobController.getSearch);
router.patch('/jobs/:job_id', authenticate, jobController.trackJob);
router.post('/scrape', authenticate, jobController.triggerScrape);

router.get('/preferences/:user_id', authenticate, authorizeOwner, preferencesController.getPreferences);
router.post('/preferences', authenticate, preferencesController.updatePreferences);

router.get('/resume/:user_id', authenticate, authorizeOwner, resumeController.getBaseResume);
router.post('/resume', authenticate, resumeController.updateBaseResume);
router.post('/resume/parse', authenticate, resumeController.uploadAndParseResume);

export default router;
