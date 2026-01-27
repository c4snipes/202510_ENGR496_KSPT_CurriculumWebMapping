import admin from 'firebase-admin';

/**
 * Middleware to log all write operations to audit_log collection
 *
 * @param {string} action - Type of action: 'create', 'update', 'delete', 'role_change'
 * @param {string} collection - Collection being modified
 * @returns {Function} Express middleware
 */
export function auditLog(action, collection) {
  return async (req, res, next) => {
    // Store original res.json to intercept successful responses
    const originalJson = res.json.bind(res);

    // Override res.json to log after successful operation
    res.json = async (body) => {
      // Only log successful operations (2xx status codes)
      if (res.statusCode >= 200 && res.statusCode < 300) {
        try {
          // Get Firestore instance (lazy initialization)
          const db = admin.firestore();

          // Get document ID from params or response body
          const documentId = req.params.id || body.id || body.documentId;

          // Create audit log entry
          await db.collection('audit_log').add({
            timestamp: admin.firestore.FieldValue.serverTimestamp(),
            userId: req.user.uid,
            userEmail: req.user.email,
            action,
            collection,
            documentId,
            changes: {
              before: req.originalDocument || null,
              after: action === 'delete' ? null : (body.data || body)
            }
          });

          console.log(`📝 Audit log: ${action} on ${collection}/${documentId} by ${req.user.email}`);
        } catch (error) {
          console.error('❌ Failed to write audit log:', error);
          // Don't fail the request if audit logging fails
        }
      }

      return originalJson(body);
    };

    next();
  };
}

/**
 * Middleware to capture original document state before updates/deletes
 * Attach to req.originalDocument for audit logging
 */
export function captureOriginal(collectionName) {
  return async (req, res, next) => {
    if (req.params.id) {
      try {
        // Get Firestore instance (lazy initialization)
        const db = admin.firestore();

        const docRef = db.collection(collectionName).doc(req.params.id);
        const doc = await docRef.get();

        if (doc.exists) {
          req.originalDocument = { id: doc.id, ...doc.data() };
        }
      } catch (error) {
        console.error('❌ Failed to capture original document:', error);
      }
    }

    next();
  };
}
